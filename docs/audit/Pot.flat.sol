// SPDX-License-Identifier: MIT
pragma solidity =0.8.28;

// src/Pot.sol

interface IQtumd {
    function request(uint32 callbackGas, bytes32 tag) external payable returns (uint256);
    function quote(uint32 callbackGas) external view returns (uint256);
}

/// Code a packet wallet delegates to with EIP-7702. The money stays in the packet wallet; QoreChain only lets
/// it leave while the wallet's own EVM window is open, so the window caps what and until when anything is paid.
contract Packet {
    Pot public immutable pot;

    constructor(Pot pot_) {
        pot = pot_;
    }

    function pay(address to, uint256 amount) external {
        require(msg.sender == address(pot), "only pot");
        (bool ok,) = to.call{value: amount}("");
        require(ok, "pay failed");
    }

    /// Anyone may sweep once the packet has closed; leftovers only ever go to the pot.
    function sweep() external {
        (uint64 deadline,) = pot.packets(address(this));
        require(deadline != 0 && block.timestamp > deadline + pot.SWEEP_DELAY(), "still open");
        (bool ok,) = address(pot).call{value: address(this).balance}("");
        require(ok, "sweep failed");
    }

    receive() external payable {}
}

/// Registers packets, takes grabs, asks Qtum'd for each share, and holds the common pot that pays sponsorships.
contract Pot {
    struct Info {
        uint64 deadline;
        address lock;
    }

    struct Pending {
        address packet;
        address grabber;
    }

    uint32 public constant CALLBACK_GAS = 200_000;
    uint256 public constant DUST = 0.001 ether;
    uint256 public constant SWEEP_DELAY = 60;
    // A window lasts at most 17,280 blocks (about 6.9 h at 1.43 s), so a packet must close well before that.
    uint256 public constant MAX_OPEN = 6 hours + 5 minutes;

    IQtumd public immutable qtumd;
    Packet public immutable packetCode;
    bytes32 public immutable codeHash;

    mapping(address => Info) public packets;
    mapping(address => mapping(address => bool)) public grabbed;
    mapping(uint256 => Pending) public pending;
    mapping(address => uint256) public voucher;
    uint256 public reserved;

    event Dropped(address indexed packet, uint64 deadline, address lock, string note);
    event Grabbed(address indexed packet, address indexed grabber, uint256 id);
    event Paid(address indexed packet, address indexed grabber, uint256 amount, bool ok, uint256 won);
    event Sponsored(address indexed packet, address indexed grabber, uint256 amount);

    constructor(IQtumd qtumd_) {
        qtumd = qtumd_;
        packetCode = new Packet(this);
        codeHash = keccak256(abi.encodePacked(hex"ef0100", address(packetCode)));
    }

    /// The packet wallet signs its own registration, so nobody can register a wallet that is not theirs.
    function register(address packet, uint64 deadline, address lock, string calldata note, uint8 v, bytes32 r, bytes32 s)
        external
    {
        require(packets[packet].deadline == 0, "registered");
        require(keccak256(packet.code) == codeHash, "not a packet");
        require(deadline > block.timestamp && deadline <= block.timestamp + MAX_OPEN, "bad deadline");
        bytes32 h = keccak256(abi.encode("qpack/drop", block.chainid, address(this), packet, deadline, lock, keccak256(bytes(note))));
        require(ecrecover(h, v, r, s) == packet, "bad signature");
        packets[packet] = Info(deadline, lock);
        emit Dropped(packet, deadline, lock, note);
    }

    /// Anyone may pay the Qtum'd fee for a grab (our relay does). A locked packet needs the answer key's
    /// signature over the grabber, so a correct answer seen in the mempool pays only its owner.
    function grab(address packet, address grabber, uint8 v, bytes32 r, bytes32 s) external payable returns (uint256 id) {
        Info memory p = packets[packet];
        require(p.deadline != 0 && block.timestamp <= p.deadline, "closed");
        require(!grabbed[packet][grabber], "already grabbed");
        if (p.lock != address(0)) {
            bytes32 h = keccak256(abi.encode("qpack/grab", block.chainid, address(this), packet, grabber));
            require(ecrecover(h, v, r, s) == p.lock, "wrong answer");
        }
        grabbed[packet][grabber] = true;
        id = qtumd.request{value: msg.value}(CALLBACK_GAS, bytes32(0));
        pending[id] = Pending(packet, grabber);
        emit Grabbed(packet, grabber, id);
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(msg.sender == address(qtumd), "only qtumd");
        Pending memory g = pending[id];
        require(g.packet != address(0), "unknown");
        delete pending[id];

        uint256 left = g.packet.balance;
        uint256 amount = left * (500 + uint256(result) % 2501) / 10_000; // 5% to 30% of what is left
        if (left - amount < DUST) amount = left;
        bool ok;
        try Packet(payable(g.packet)).pay(g.grabber, amount) {
            ok = true;
        } catch {}

        uint256 won;
        if (uint256(keccak256(abi.encode(result, 1))) % 10 == 0) {
            // Up to 10% of the pot that is not already promised to someone.
            won = (address(this).balance - reserved) * (uint256(keccak256(abi.encode(result, 2))) % 1001) / 10_000;
            voucher[g.grabber] += won;
            reserved += won;
        }
        emit Paid(g.packet, g.grabber, ok ? amount : 0, ok, won);
    }

    /// A voucher is spent by topping up the holder's next packet before it opens its window and registers.
    function sponsor(address packet, address holder, uint8 v, bytes32 r, bytes32 s) external {
        uint256 amount = voucher[holder];
        require(amount > 0, "no voucher");
        require(packets[packet].deadline == 0, "registered");
        bytes32 h = keccak256(abi.encode("qpack/sponsor", block.chainid, address(this), packet));
        require(ecrecover(h, v, r, s) == holder, "bad signature");
        voucher[holder] = 0;
        reserved -= amount;
        (bool ok,) = packet.call{value: amount}("");
        require(ok, "send failed");
        emit Sponsored(packet, holder, amount);
    }

    receive() external payable {}
}
