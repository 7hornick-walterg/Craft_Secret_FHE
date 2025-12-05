// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract CraftSecretFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public isProvider;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    struct Recipe {
        euint32 ingredient1;
        euint32 ingredient2;
        euint32 ingredient3;
        euint32 expectedOutput;
    }
    mapping(uint256 => Recipe) public encryptedRecipes;
    uint256 public numRecipes;

    struct Attempt {
        euint32 playerIngredient1;
        euint32 playerIngredient2;
        euint32 playerIngredient3;
        euint32 actualOutput;
    }
    mapping(uint256 => Attempt) public encryptedAttempts;
    uint256 public numAttempts;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    uint256 public currentBatchId;
    bool public batchOpen;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event PauseToggled(bool paused);
    event CooldownSet(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 batchId);
    event BatchClosed(uint256 batchId);
    event RecipeSubmitted(address indexed provider, uint256 recipeIndex);
    event CraftingAttempted(address indexed player, uint256 attemptIndex);
    event DecryptionRequested(uint256 indexed requestId, uint256 batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 batchId, bool success);

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchClosedOrFull();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidBatchOperation();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        isProvider[owner] = true;
        emit ProviderAdded(owner);
        cooldownSeconds = 60; 
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        if (!isProvider[provider]) {
            isProvider[provider] = true;
            emit ProviderAdded(provider);
        }
    }

    function removeProvider(address provider) external onlyOwner {
        if (isProvider[provider]) {
            isProvider[provider] = false;
            emit ProviderRemoved(provider);
        }
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PauseToggled(_paused);
    }

    function setCooldownSeconds(uint256 _cooldownSeconds) external onlyOwner {
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = _cooldownSeconds;
        emit CooldownSet(oldCooldown, _cooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        if (batchOpen) revert InvalidBatchOperation();
        currentBatchId++;
        batchOpen = true;
        numRecipes = 0; 
        numAttempts = 0;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        if (!batchOpen) revert InvalidBatchOperation();
        batchOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitRecipe(
        euint32 _ingredient1,
        euint32 _ingredient2,
        euint32 _ingredient3,
        euint32 _expectedOutput
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (!batchOpen || numRecipes >= 10) revert BatchClosedOrFull();
        _initIfNeeded(_ingredient1);
        _initIfNeeded(_ingredient2);
        _initIfNeeded(_ingredient3);
        _initIfNeeded(_expectedOutput);

        encryptedRecipes[numRecipes] = Recipe({
            ingredient1: _ingredient1,
            ingredient2: _ingredient2,
            ingredient3: _ingredient3,
            expectedOutput: _expectedOutput
        });
        numRecipes++;

        lastSubmissionTime[msg.sender] = block.timestamp;
        emit RecipeSubmitted(msg.sender, numRecipes - 1);
    }

    function attemptCrafting(
        euint32 _playerIngredient1,
        euint32 _playerIngredient2,
        euint32 _playerIngredient3
    ) external whenNotPaused checkSubmissionCooldown {
        if (!batchOpen || numAttempts >= 100) revert BatchClosedOrFull();
        _initIfNeeded(_playerIngredient1);
        _initIfNeeded(_playerIngredient2);
        _initIfNeeded(_playerIngredient3);

        euint32 actualOutput = FHE.asEuint32(0);
        for (uint256 i = 0; i < numRecipes; i++) {
            Recipe storage recipe = encryptedRecipes[i];
            ebool match1 = _playerIngredient1.eq(recipe.ingredient1);
            ebool match2 = _playerIngredient2.eq(recipe.ingredient2);
            ebool match3 = _playerIngredient3.eq(recipe.ingredient3);
            ebool isMatch = match1.and(match2).and(match3);
            actualOutput = isMatch.select(recipe.expectedOutput, actualOutput);
        }
        encryptedAttempts[numAttempts] = Attempt({
            playerIngredient1: _playerIngredient1,
            playerIngredient2: _playerIngredient2,
            playerIngredient3: _playerIngredient3,
            actualOutput: actualOutput
        });
        numAttempts++;

        lastSubmissionTime[msg.sender] = block.timestamp;
        emit CraftingAttempted(msg.sender, numAttempts - 1);
    }

    function requestDiscovery(uint256 attemptIndex) external whenNotPaused checkDecryptionCooldown {
        if (attemptIndex >= numAttempts) revert(); 
        Attempt storage attempt = encryptedAttempts[attemptIndex];

        euint32[] memory ctsArray = new euint32[](4);
        ctsArray[0] = attempt.playerIngredient1;
        ctsArray[1] = attempt.playerIngredient2;
        ctsArray[2] = attempt.playerIngredient3;
        ctsArray[3] = attempt.actualOutput;

        bytes32 stateHash = _hashCiphertexts(ctsArray);
        uint256 requestId = FHE.requestDecryption(ctsArray, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext({
            batchId: currentBatchId,
            stateHash: stateHash,
            processed: false
        });
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, currentBatchId);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();
        DecryptionContext storage ctx = decryptionContexts[requestId];

        euint32[] memory ctsArray = new euint32[](4);
        for (uint256 i = 0; i < numAttempts; i++) {
            Attempt storage attempt = encryptedAttempts[i];
            if (FHE.toBytes32(attempt.actualOutput) == FHE.toBytes32(ctsArray[3])) {
                ctsArray[0] = attempt.playerIngredient1;
                ctsArray[1] = attempt.playerIngredient2;
                ctsArray[2] = attempt.playerIngredient3;
                ctsArray[3] = attempt.actualOutput;
                break;
            }
        }

        bytes32 currentHash = _hashCiphertexts(ctsArray);
        if (currentHash != ctx.stateHash) revert StateMismatch();
        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 actualOutputCleartext = abi.decode(cleartexts, (uint256));
        bool success = actualOutputCleartext != 0;

        ctx.processed = true;
        emit DecryptionCompleted(requestId, ctx.batchId, success);
    }

    function _hashCiphertexts(euint32[] memory ctsArray) internal pure returns (bytes32) {
        bytes32[4] memory b32Array;
        for (uint i = 0; i < ctsArray.length; i++) {
            b32Array[i] = FHE.toBytes32(ctsArray[i]);
        }
        return keccak256(abi.encode(b32Array, address(this)));
    }

    function _initIfNeeded(euint32 val) internal {
        if (!FHE.isInitialized(val)) {
            FHE.asEuint32(0); 
        }
    }

    function _requireInitialized(euint32 val) internal view {
        if (!FHE.isInitialized(val)) revert();
    }
}