// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Pot, Packet, IQtumd} from "../src/Pot.sol";

contract MockQtumd is IQtumd {
    uint256 public last;

    function request(uint32, bytes32) external payable returns (uint256) {
        return ++last;
    }

    function quote(uint32) external pure returns (uint256) {
        return 0;
    }
}

// The EVM window itself is a chain feature Foundry cannot run; the live test on testnet covers it.
contract PotTest is Test {
    MockQtumd qtumd;
    Pot pot;
    uint256 constant PACKET_KEY = 0xA11CE;
    address packet;
    address constant BOB = address(0xB0B);
    address constant EVE = address(0xE5E);

    function setUp() public {
        vm.warp(1_800_000_000);
        qtumd = new MockQtumd();
        pot = new Pot(qtumd);
        packet = vm.addr(PACKET_KEY);
        vm.signAndAttachDelegation(address(pot.packetCode()), PACKET_KEY);
        vm.deal(packet, 1 ether);
    }

    function _sign(uint256 key, bytes32 h) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        (v, r, s) = vm.sign(key, h);
    }

    function _drop(uint64 deadline, address lock) internal {
        bytes32 h = keccak256(abi.encode("qpack/drop", block.chainid, address(pot), packet, deadline, lock, keccak256("hi")));
        (uint8 v, bytes32 r, bytes32 s) = _sign(PACKET_KEY, h);
        pot.register(packet, deadline, lock, "hi", v, r, s);
    }

    function _answerKey(string memory answer) internal view returns (uint256) {
        return uint256(keccak256(abi.encodePacked(packet, ":", answer))) % (type(uint256).max / 2) + 1;
    }

    function _grabSig(uint256 key, address grabber) internal view returns (uint8, bytes32, bytes32) {
        return _sign(key, keccak256(abi.encode("qpack/grab", block.chainid, address(pot), packet, grabber)));
    }

    function test_registerNeedsThePacketsOwnSignatureAndDelegation() public {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 h = keccak256(abi.encode("qpack/drop", block.chainid, address(pot), packet, deadline, address(0), keccak256("hi")));
        (uint8 v, bytes32 r, bytes32 s) = _sign(0xBAD, h);
        vm.expectRevert("bad signature");
        pot.register(packet, deadline, address(0), "hi", v, r, s);

        // A plain wallet that never delegated to Packet cannot be registered.
        address plain = vm.addr(0xD00D);
        h = keccak256(abi.encode("qpack/drop", block.chainid, address(pot), plain, deadline, address(0), keccak256("hi")));
        (v, r, s) = _sign(0xD00D, h);
        vm.expectRevert("not a packet");
        pot.register(plain, deadline, address(0), "hi", v, r, s);

        // Longer than a window can stay open.
        vm.expectRevert("bad deadline");
        this.drop(uint64(block.timestamp + 7 hours));
    }

    function drop(uint64 deadline) external {
        _drop(deadline, address(0));
    }

    function test_lockedAnswerPaysOnlyTheGrabberItWasSignedFor() public {
        uint256 key = _answerKey("believe");
        _drop(uint64(block.timestamp + 1 hours), vm.addr(key));

        (uint8 v, bytes32 r, bytes32 s) = _grabSig(_answerKey("belief"), BOB);
        vm.expectRevert("wrong answer");
        pot.grab(packet, BOB, v, r, s);

        // Eve copies Bob's correct signature from the mempool and names herself: refused.
        (v, r, s) = _grabSig(key, BOB);
        vm.expectRevert("wrong answer");
        pot.grab(packet, EVE, v, r, s);

        pot.grab(packet, BOB, v, r, s);
        vm.expectRevert("already grabbed");
        pot.grab(packet, BOB, v, r, s);
    }

    function test_noGrabAfterTheDeadline() public {
        _drop(uint64(block.timestamp + 10 minutes), address(0));
        vm.warp(block.timestamp + 10 minutes + 1);
        vm.expectRevert("closed");
        pot.grab(packet, BOB, 0, 0, 0);
    }

    function test_shareIsFiveToThirtyPercentAndDustEmptiesThePacket() public {
        _drop(uint64(block.timestamp + 1 hours), address(0));
        uint256 id = pot.grab(packet, BOB, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, bytes32(uint256(0))); // lowest draw
        assertEq(BOB.balance, 0.05 ether);

        id = pot.grab(packet, EVE, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, bytes32(uint256(2500))); // highest draw: 30% of the 0.95 left
        assertEq(EVE.balance, 0.285 ether);

        vm.deal(packet, 0.00105 ether);
        address carol = address(0xCA401);
        id = pot.grab(packet, carol, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, bytes32(uint256(0)));
        assertEq(carol.balance, 0.00105 ether);
        assertEq(packet.balance, 0);
    }

    function test_onlyQtumdAnswersAndEachAnswerOnce() public {
        _drop(uint64(block.timestamp + 1 hours), address(0));
        uint256 id = pot.grab(packet, BOB, 0, 0, 0);
        vm.expectRevert("only qtumd");
        pot.onRandom(id, bytes32(0));
        vm.startPrank(address(qtumd));
        pot.onRandom(id, bytes32(0));
        vm.expectRevert("unknown");
        pot.onRandom(id, bytes32(0));
        vm.stopPrank();
    }

    function test_onlyThePotCanPayAndSweepWaitsForTheDelay() public {
        uint64 deadline = uint64(block.timestamp + 10 minutes);
        _drop(deadline, address(0));
        vm.prank(EVE);
        vm.expectRevert("only pot");
        Packet(payable(packet)).pay(EVE, 1 ether);

        vm.warp(deadline + 60);
        vm.expectRevert("still open");
        Packet(payable(packet)).sweep();
        vm.warp(deadline + 61);
        Packet(payable(packet)).sweep();
        assertEq(address(pot).balance, 1 ether);
        assertEq(packet.balance, 0);
    }

    function test_voucherIsCappedByTheUnpromisedPotAndSpentOnce() public {
        vm.deal(address(pot), 100 ether);
        _drop(uint64(block.timestamp + 1 hours), address(0));
        // Find a draw that wins a sponsorship (1 in 10) with the full 10%.
        bytes32 result;
        for (uint256 i;; i++) {
            result = bytes32(i);
            if (uint256(keccak256(abi.encode(result, 1))) % 10 == 0 && uint256(keccak256(abi.encode(result, 2))) % 1001 == 1000) break;
        }
        uint256 id = pot.grab(packet, BOB, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, result);
        assertEq(pot.voucher(BOB), 10 ether);

        id = pot.grab(packet, EVE, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, result);
        assertEq(pot.voucher(EVE), 9 ether); // 10% of the 90 not promised to Bob

        address next = vm.addr(0xBEEF);
        (uint8 v, bytes32 r, bytes32 s) = _sign(0xB0B, keccak256(abi.encode("qpack/sponsor", block.chainid, address(pot), next)));
        vm.expectRevert("bad signature");
        pot.sponsor(next, BOB, v, r, s);
    }

    function test_holderSpendsVoucherOnItsNextPacket() public {
        vm.deal(address(pot), 100 ether);
        _drop(uint64(block.timestamp + 1 hours), address(0));
        uint256 holderKey = 0x5EED;
        address holder = vm.addr(holderKey);
        bytes32 result;
        for (uint256 i;; i++) {
            result = bytes32(i);
            if (uint256(keccak256(abi.encode(result, 1))) % 10 == 0 && uint256(keccak256(abi.encode(result, 2))) % 1001 == 500) break;
        }
        uint256 id = pot.grab(packet, holder, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, result);
        assertEq(pot.voucher(holder), 5 ether);

        address next = vm.addr(0xBEEF);
        (uint8 v, bytes32 r, bytes32 s) = _sign(holderKey, keccak256(abi.encode("qpack/sponsor", block.chainid, address(pot), next)));
        pot.sponsor(next, holder, v, r, s);
        assertEq(next.balance, 5 ether);
        assertEq(pot.reserved(), 0);
        vm.expectRevert("no voucher");
        pot.sponsor(next, holder, v, r, s);
    }

    function test_fuzz_shareStaysWithinFiveToThirtyPercent(uint256 draw, uint96 balance) public {
        vm.assume(balance > 0);
        vm.deal(packet, balance);
        _drop(uint64(block.timestamp + 1 hours), address(0));
        uint256 id = pot.grab(packet, BOB, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, bytes32(draw));
        uint256 got = BOB.balance;
        // Either a share inside the advertised range, or the whole packet when what would be left is dust.
        // Even the biggest share leaves 70%, so the packet only empties when that 70% is under the dust line.
        if (got == balance) assertLt(uint256(balance) * 70 / 100, 0.001 ether);
        else {
            assertGe(got, uint256(balance) * 5 / 100);
            assertLe(got, uint256(balance) * 30 / 100);
            assertGe(packet.balance, 0.001 ether);
        }
    }

    function test_grabberThatRefusesPaymentDoesNotJamTheDraw() public {
        _drop(uint64(block.timestamp + 1 hours), address(0));
        address refuser = address(new Refuser());
        uint256 id = pot.grab(packet, refuser, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, bytes32(0));
        assertEq(packet.balance, 1 ether);
        (address left,) = pot.pending(id);
        assertEq(left, address(0));
    }

    function test_voucherCannotTopUpAPacketAlreadyOpen() public {
        vm.deal(address(pot), 100 ether);
        _drop(uint64(block.timestamp + 1 hours), address(0));
        uint256 holderKey = 0x5EED;
        address holder = vm.addr(holderKey);
        bytes32 result;
        for (uint256 i;; i++) {
            result = bytes32(i);
            if (uint256(keccak256(abi.encode(result, 1))) % 10 == 0 && uint256(keccak256(abi.encode(result, 2))) % 1001 > 0) break;
        }
        uint256 id = pot.grab(packet, holder, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, result);
        (uint8 v, bytes32 r, bytes32 s) = _sign(holderKey, keccak256(abi.encode("qpack/sponsor", block.chainid, address(pot), packet)));
        vm.expectRevert("registered");
        pot.sponsor(packet, holder, v, r, s);
    }

    function test_deadlineMayBeSixHoursFiveMinutesAndNoMore() public {
        vm.expectRevert("bad deadline");
        this.drop(uint64(block.timestamp + 6 hours + 5 minutes + 1));
        vm.expectRevert("bad deadline");
        this.drop(uint64(block.timestamp));
        this.drop(uint64(block.timestamp + 6 hours + 5 minutes));
    }
}

contract Refuser {
    receive() external payable {
        revert("no thanks");
    }
}

/// Random grabs, draws and sponsorships, to check the pot never promises more than it holds.
contract Handler is Test {
    Pot pot;
    MockQtumd qtumd;
    address packet;
    uint256[] public holders;
    uint256 n;

    constructor(Pot pot_, MockQtumd qtumd_, address packet_) {
        pot = pot_;
        qtumd = qtumd_;
        packet = packet_;
    }

    function grabAndDraw(uint256 who, bytes32 result) external {
        uint256 key = bound(who, 1, 50);
        address grabber = vm.addr(key);
        if (pot.grabbed(packet, grabber)) return;
        uint256 id = pot.grab(packet, grabber, 0, 0, 0);
        vm.prank(address(qtumd));
        pot.onRandom(id, result);
        holders.push(key);
    }

    function sponsor(uint256 pick) external {
        if (holders.length == 0) return;
        uint256 key = holders[pick % holders.length];
        if (pot.voucher(vm.addr(key)) == 0) return;
        address next = vm.addr(1000 + ++n);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encode("qpack/sponsor", block.chainid, address(pot), next)));
        pot.sponsor(next, vm.addr(key), v, r, s);
    }

    function topUpPot(uint96 amount) external {
        vm.deal(address(pot), address(pot).balance + bound(amount, 0, 10 ether));
    }

    function owed() external view returns (uint256 sum) {
        for (uint256 key = 1; key <= 50; key++) sum += pot.voucher(vm.addr(key));
    }
}

contract PotInvariantTest is Test {
    Pot pot;
    Handler handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        MockQtumd qtumd = new MockQtumd();
        pot = new Pot(qtumd);
        uint256 key = 0xA11CE;
        address packet = vm.addr(key);
        vm.signAndAttachDelegation(address(pot.packetCode()), key);
        vm.deal(packet, 100 ether);
        vm.deal(address(pot), 100 ether);
        uint64 deadline = uint64(block.timestamp + 6 hours);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encode("qpack/drop", block.chainid, address(pot), packet, deadline, address(0), keccak256("hi"))));
        pot.register(packet, deadline, address(0), "hi", v, r, s);
        handler = new Handler(pot, qtumd, packet);
        targetContract(address(handler));
    }

    function invariant_vouchersAddUpAndThePotCoversThem() public view {
        assertEq(handler.owed(), pot.reserved());
        assertGe(address(pot).balance, pot.reserved());
    }
}
