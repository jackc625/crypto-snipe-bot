// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title RugPull: the rug token of the anti-rug fork tests.
///
/// @notice A plain ERC20 with a public mint. The fork test
///         (test/fork/antiRugDetector.fork.test.ts) deploys it on the Hardhat fork, pairs it with WETH
///         in a real Uniswap V2 pair or a real Uniswap V3 pool (through the real router and position
///         manager), lets the bot hold a position in that pair or pool, and then pulls the liquidity
///         the way a rugger does: a router removal to a wallet, a removal to a locker, an LP transfer
///         to 0xdEaD, or a position manager decreaseLiquidity with or without its collect. The rug
///         events the bot's detector reads are the real pair's and pool's own logs.
///
///         Phase 28 plan 28-30 (AUD-TESTI-022): before, this contract emitted copies of the pair and
///         pool events from its own address and the test faked every read, so no real pair or pool
///         was ever read.
contract RugPull is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    /// @notice Mint helper for test setup (the same public mint FakeToken.sol and Honeypot.sol have).
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
