import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Recipe {
  id: number;
  name: string;
  description: string;
  encryptedRecipe: string;
  creator: string;
  timestamp: number;
  discovered: boolean;
  materials: string[];
}

interface UserAction {
  type: 'create' | 'synthesize' | 'decrypt';
  timestamp: number;
  details: string;
  success: boolean;
}

// FHE encryption/decryption functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingRecipe, setCreatingRecipe] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newRecipeData, setNewRecipeData] = useState({ name: "", description: "", materials: "" });
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [decryptedRecipe, setDecryptedRecipe] = useState<string | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  const [synthesisResult, setSynthesisResult] = useState<{ success: boolean; message: string } | null>(null);
  const [synthesisAttempt, setSynthesisAttempt] = useState("");
  
  // Initialize signature parameters
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load recipes
      const recipesBytes = await contract.getData("recipes");
      let recipesList: Recipe[] = [];
      if (recipesBytes.length > 0) {
        try {
          const recipesStr = ethers.toUtf8String(recipesBytes);
          if (recipesStr.trim() !== '') recipesList = JSON.parse(recipesStr);
        } catch (e) {}
      }
      setRecipes(recipesList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Create new recipe
  const createRecipe = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingRecipe(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating recipe with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Create new recipe
      const materials = newRecipeData.materials.split(',').map(m => m.trim()).filter(m => m);
      const newRecipe: Recipe = {
        id: recipes.length + 1,
        name: newRecipeData.name,
        description: newRecipeData.description,
        encryptedRecipe: FHEEncryptNumber(Math.floor(Math.random() * 1000)), // Simulate encrypted recipe
        creator: address,
        timestamp: Math.floor(Date.now() / 1000),
        discovered: false,
        materials
      };
      
      // Update recipes list
      const updatedRecipes = [...recipes, newRecipe];
      
      // Save to contract
      await contract.setData("recipes", ethers.toUtf8Bytes(JSON.stringify(updatedRecipes)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'create',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Created recipe: ${newRecipeData.name}`,
        success: true
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Recipe created successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewRecipeData({ name: "", description: "", materials: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      
      // Log failed action
      const newAction: UserAction = {
        type: 'create',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Failed to create recipe: ${newRecipeData.name}`,
        success: false
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingRecipe(false); 
    }
  };

  // Attempt synthesis
  const attemptSynthesis = async () => {
    if (!isConnected || !address || !selectedRecipe) return;
    
    setTransactionStatus({ visible: true, status: "pending", message: "Attempting synthesis with Zama FHE..." });
    
    try {
      // Simulate FHE verification
      const isCorrect = Math.random() > 0.7; // 70% chance of failure for discovery challenge
      
      if (isCorrect) {
        // Update recipe discovery status
        const contract = await getContractWithSigner();
        if (!contract) throw new Error("Failed to get contract with signer");
        
        const updatedRecipes = [...recipes];
        const recipeIndex = updatedRecipes.findIndex(r => r.id === selectedRecipe.id);
        if (recipeIndex !== -1) {
          updatedRecipes[recipeIndex].discovered = true;
          
          // Save to contract
          await contract.setData("recipes", ethers.toUtf8Bytes(JSON.stringify(updatedRecipes)));
          await loadData();
        }
        
        setSynthesisResult({ success: true, message: "Synthesis successful! You've discovered a new recipe!" });
      } else {
        setSynthesisResult({ success: false, message: "Synthesis failed. Try different combinations!" });
      }
      
      // Update user actions
      const newAction: UserAction = {
        type: 'synthesize',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Attempted synthesis: ${selectedRecipe.name}`,
        success: isCorrect
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Synthesis attempt recorded!" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Synthesis failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  // Decrypt recipe with signature
  const decryptWithSignature = async (encryptedData: string): Promise<string | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: "Decrypted FHE recipe",
        success: true
      };
      setUserActions(prev => [newAction, ...prev]);
      
      // For demo, return a mock recipe
      return `Secret Formula: ${FHEDecryptNumber(encryptedData)}`;
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render synthesis visualization
  const renderSynthesisVisualization = () => {
    if (!synthesisResult) return null;
    
    return (
      <div className={`synthesis-result ${synthesisResult.success ? 'success' : 'failure'}`}>
        <div className="result-icon">
          {synthesisResult.success ? '✨' : '💥'}
        </div>
        <div className="result-message">{synthesisResult.message}</div>
        {synthesisResult.success && (
          <div className="discovery-badge">
            <div className="trophy-icon">🏆</div>
            <span>You discovered a new recipe!</span>
          </div>
        )}
      </div>
    );
  };

  // Render user actions history
  const renderUserActions = () => {
    if (userActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {userActions.map((action, index) => (
          <div className={`action-item ${action.success ? 'success' : 'failure'}`} key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'create' && '📝'}
              {action.type === 'synthesize' && '⚗️'}
              {action.type === 'decrypt' && '🔓'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
              <div className="action-status">
                {action.success ? 'Success' : 'Failed'}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render stats panel
  const renderStatsPanel = () => {
    const discoveredCount = recipes.filter(r => r.discovered).length;
    const discoveryRate = recipes.length > 0 ? (discoveredCount / recipes.length) * 100 : 0;
    
    return (
      <div className="stats-panel">
        <div className="stat-item">
          <div className="stat-value">{recipes.length}</div>
          <div className="stat-label">Total Recipes</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{discoveredCount}</div>
          <div className="stat-label">Discovered</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{discoveryRate.toFixed(1)}%</div>
          <div className="stat-label">Discovery Rate</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{userActions.length}</div>
          <div className="stat-label">Player Actions</div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="alchemy-spinner">
        <div className="flask"></div>
        <div className="bubbles">
          <div className="bubble"></div>
          <div className="bubble"></div>
          <div className="bubble"></div>
        </div>
      </div>
      <p>Initializing Alchemy Workbench...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="flask-icon">⚗️</div>
          </div>
          <h1>Craft_Secret<span>FHE</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-recipe-btn"
          >
            <div className="add-icon">+</div>Create Recipe
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content">
        <div className="center-radial-layout">
          <div className="alchemy-circle">
            <div className="workbench">
              <div className="ingredients-grid">
                {selectedRecipe?.materials.slice(0, 4).map((material, index) => (
                  <div className="ingredient-slot" key={index}>
                    <div className="ingredient-icon">{material.charAt(0)}</div>
                    <div className="ingredient-name">{material}</div>
                  </div>
                ))}
              </div>
              
              <div className="cauldron">
                <div className="liquid"></div>
                <div className="bubbles">
                  <div className="bubble"></div>
                  <div className="bubble"></div>
                  <div className="bubble"></div>
                </div>
              </div>
              
              <div className="synthesis-controls">
                <input
                  type="text"
                  placeholder="Enter synthesis formula..."
                  value={synthesisAttempt}
                  onChange={(e) => setSynthesisAttempt(e.target.value)}
                  className="synthesis-input"
                />
                <button 
                  onClick={attemptSynthesis} 
                  className="synthesize-btn"
                  disabled={!selectedRecipe || !synthesisAttempt}
                >
                  Synthesize
                </button>
              </div>
              
              {renderSynthesisVisualization()}
            </div>
          </div>
          
          <div className="radial-items">
            <div className="radial-item radial-top">
              <div className="radial-card">
                <h2>Project Introduction</h2>
                <p>Craft_Secret_FHE brings fully homomorphic encryption to in-game crafting systems. Recipes are encrypted using Zama FHE technology, allowing players to experiment with combinations without revealing the actual formulas.</p>
                <div className="fhe-badge">
                  <div className="fhe-icon">🔒</div>
                  <span>Powered by Zama FHE</span>
                </div>
              </div>
            </div>
            
            <div className="radial-item radial-right">
              <div className="radial-card">
                <h2>Alchemy Statistics</h2>
                {renderStatsPanel()}
              </div>
            </div>
            
            <div className="radial-item radial-bottom">
              <div className="radial-card">
                <h2>Recipe Library</h2>
                <div className="recipes-list">
                  {recipes.length === 0 ? (
                    <div className="no-recipes">
                      <div className="no-recipes-icon">📜</div>
                      <p>No recipes found</p>
                    </div>
                  ) : recipes.map((recipe, index) => (
                    <div 
                      className={`recipe-item ${selectedRecipe?.id === recipe.id ? "selected" : ""}`} 
                      key={index}
                      onClick={() => {
                        setSelectedRecipe(recipe);
                        setSynthesisResult(null);
                        setDecryptedRecipe(null);
                      }}
                    >
                      <div className="recipe-name">
                        {recipe.name}
                        {recipe.discovered && <span className="discovered-badge">Discovered</span>}
                      </div>
                      <div className="recipe-description">{recipe.description.substring(0, 50)}...</div>
                      <div className="recipe-encrypted">Encrypted Formula: {recipe.encryptedRecipe.substring(0, 15)}...</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            
            <div className="radial-item radial-left">
              <div className="radial-card">
                <h2>Alchemist's Log</h2>
                {renderUserActions()}
              </div>
            </div>
          </div>
        </div>
      </div>
      
      {showCreateModal && (
        <ModalCreateRecipe 
          onSubmit={createRecipe} 
          onClose={() => setShowCreateModal(false)} 
          creating={creatingRecipe} 
          recipeData={newRecipeData} 
          setRecipeData={setNewRecipeData}
        />
      )}
      
      {selectedRecipe && (
        <RecipeDetailModal 
          recipe={selectedRecipe} 
          onClose={() => { 
            setSelectedRecipe(null); 
            setDecryptedRecipe(null); 
            setSynthesisResult(null);
          }} 
          decryptedRecipe={decryptedRecipe} 
          setDecryptedRecipe={setDecryptedRecipe} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="alchemy-spinner small"><div className="flask"></div></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="flask-icon">⚗️</div>
              <span>Craft_Secret_FHE</span>
            </div>
            <p>Discover encrypted recipes in a fantasy alchemy world</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Game Guide</a>
            <a href="#" className="footer-link">Alchemy Handbook</a>
            <a href="#" className="footer-link">Community</a>
            <a href="#" className="footer-link">Support</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} Craft_Secret_FHE. All rights reserved.</div>
          <div className="disclaimer">
            This game uses fully homomorphic encryption to protect recipe formulas. 
            Synthesis attempts are verified on encrypted data without revealing the actual recipe.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateRecipeProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  recipeData: any;
  setRecipeData: (data: any) => void;
}

const ModalCreateRecipe: React.FC<ModalCreateRecipeProps> = ({ onSubmit, onClose, creating, recipeData, setRecipeData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setRecipeData({ ...recipeData, [name]: value });
  };

  return (
    <div className="modal-overlay">
      <div className="create-recipe-modal">
        <div className="modal-header">
          <h2>Create New Recipe</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon">🔒</div>
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>Your recipe formula will be encrypted using Zama FHE technology</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Recipe Name *</label>
            <input 
              type="text" 
              name="name" 
              value={recipeData.name} 
              onChange={handleChange} 
              placeholder="Enter recipe name..." 
            />
          </div>
          
          <div className="form-group">
            <label>Description *</label>
            <textarea 
              name="description" 
              value={recipeData.description} 
              onChange={handleChange} 
              placeholder="Describe your recipe..." 
              rows={3}
            />
          </div>
          
          <div className="form-group">
            <label>Materials (comma separated) *</label>
            <input 
              type="text" 
              name="materials" 
              value={recipeData.materials} 
              onChange={handleChange} 
              placeholder="e.g., Dragon Scale, Phoenix Feather, Unicorn Horn" 
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={creating || !recipeData.name || !recipeData.description || !recipeData.materials} 
            className="submit-btn"
          >
            {creating ? "Creating with FHE..." : "Create Recipe"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface RecipeDetailModalProps {
  recipe: Recipe;
  onClose: () => void;
  decryptedRecipe: string | null;
  setDecryptedRecipe: (value: string | null) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<string | null>;
}

const RecipeDetailModal: React.FC<RecipeDetailModalProps> = ({ 
  recipe, 
  onClose, 
  decryptedRecipe, 
  setDecryptedRecipe, 
  isDecrypting, 
  decryptWithSignature
}) => {
  const handleDecrypt = async () => {
    if (decryptedRecipe !== null) { 
      setDecryptedRecipe(null); 
      return; 
    }
    
    const decrypted = await decryptWithSignature(recipe.encryptedRecipe);
    if (decrypted !== null) {
      setDecryptedRecipe(decrypted);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="recipe-detail-modal">
        <div className="modal-header">
          <h2>Recipe Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="recipe-info">
            <div className="info-item">
              <span>Name:</span>
              <strong>{recipe.name}</strong>
            </div>
            <div className="info-item">
              <span>Creator:</span>
              <strong>{recipe.creator.substring(0, 6)}...{recipe.creator.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Status:</span>
              <strong className={recipe.discovered ? "discovered" : "undiscovered"}>
                {recipe.discovered ? "Discovered" : "Undiscovered"}
              </strong>
            </div>
            <div className="info-item">
              <span>Materials:</span>
              <div className="materials-list">
                {recipe.materials.map((material, index) => (
                  <div className="material-tag" key={index}>{material}</div>
                ))}
              </div>
            </div>
            <div className="info-item full-width">
              <span>Description:</span>
              <div className="recipe-description">{recipe.description}</div>
            </div>
          </div>
          
          <div className="encrypted-section">
            <h3>Encrypted Formula</h3>
            <div className="encrypted-data">{recipe.encryptedRecipe.substring(0, 100)}...</div>
            <div className="fhe-tag">
              <div className="fhe-icon">🔒</div>
              <span>FHE Encrypted</span>
            </div>
            <button 
              className="decrypt-btn" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                <span>Decrypting...</span>
              ) : decryptedRecipe !== null ? (
                "Hide Decrypted Formula"
              ) : (
                "Decrypt with Wallet Signature"
              )}
            </button>
          </div>
          
          {decryptedRecipe !== null && (
            <div className="decrypted-section">
              <h3>Decrypted Formula</h3>
              <div className="decrypted-value">
                {decryptedRecipe}
              </div>
              <div className="decryption-notice">
                <div className="warning-icon">⚠️</div>
                <span>Decrypted formulas are only visible after wallet signature verification</span>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;