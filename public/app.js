// NoteCentral Core JavaScript

// ==========================================
// MOCK MORTGAGE NOTE DATABASE
// ==========================================
const PRELOADED_NOTES = [];

// ==========================================
// APPLICATION STATE
// ==========================================
let notesList = [];
let pendingNotesList = []; // Pending notes queue submitted by customers
let currentSolveMode = 'price'; // 'price' or 'yield'
let wizardCurrentStep = 1;
let wizardSelectedFiles = [];
let activeBiddingNote = null;
let activeNegotiationLog = null;
let chatPollInterval = null;
let dashboardPollInterval = null;
let recentlySubmittedNoteId = null;
let activeChatHistory = [];
let currentUser = null; // User login state variable
// OTP verification has been removed; new accounts are activated directly.
let pendingVerifyEmail = "";
let negotiationLogs = []; // Negotiations log database
const NEGOTIATION_STORAGE_KEY = "nc_negotiations";

function readNegotiationLogsFromStorage() {
  try {
    const stored = localStorage.getItem(NEGOTIATION_STORAGE_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch (e) {
    return [];
  }
}

function persistNegotiationLogsToStorage() {
  try {
    localStorage.setItem(NEGOTIATION_STORAGE_KEY, JSON.stringify(negotiationLogs));
  } catch (e) {
    console.warn("Unable to persist negotiation logs locally:", e);
  }
}

// ==========================================
// INITIALIZATION
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
  checkStoredUser(); // Restores sign-in session
  initNotes();
  initHeaderScroll();
  calculateNote(); // Init calculator
  
  // Setup Wizard drag and drop listeners
  setupDragAndDrop();
  
  // Set default view on load
  const hash = window.location.hash.replace('#', '') || 'home';
  switchView(hash);
});

// Load notes database from localStorage or load defaults
async function initNotes() {
  try {
    const notesRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_notes" })
    });
    const notesData = await notesRes.json();
    if (notesData.success) {
      notesList = notesData.notes || [];
    }
  } catch (err) {
    console.error("Failed to load notes from server:", err);
  }

  try {
    const negoRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const negoData = await negoRes.json();
    if (negoData.success) {
      negotiationLogs = negoData.negotiations || [];
    }
  } catch (err) {
    console.error("Failed to load negotiations from server:", err);
  }
  
  renderNotes();
  if (currentUser) {
    renderDashboard();
  }
}

async function saveNotesToServer() {
  try {
    await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_notes", notes: notesList })
    });
  } catch (err) {
    console.error("Failed to save notes to server:", err);
  }
}

async function saveNegotiationsToServer() {
  try {
    const res = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_negotiations", negotiations: negotiationLogs })
    });
    const data = await res.json();
    if (!data.success) {
      console.error("Server rejected negotiation save:", data.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Failed to save negotiations to server:", err);
    return false;
  }
}

function initHeaderScroll() {
  const header = document.getElementById("main-header");
  window.addEventListener("scroll", () => {
    if (window.scrollY > 50) {
      header.classList.add("scrolled");
    } else {
      header.classList.remove("scrolled");
    }
  });
}

async function switchView(viewName) {
  // Check authorization for Sell Note Wizard and Dashboard
  if ((viewName === 'wizard' || viewName === 'dashboard') && !currentUser) {
    showNotificationToast(
      'Authentication Required',
      `Please sign in or register to access the ${viewName === 'wizard' ? 'Sell Note Wizard' : 'My Dashboard'}.`,
      null
    );
    openLoginModal();
    
    // Redirect hash and active states back to current or home
    const currentHash = window.location.hash.replace('#', '') || 'home';
    const fallbackView = (currentHash !== 'wizard' && currentHash !== 'dashboard') ? currentHash : 'home';
    
    const panels = document.querySelectorAll(".view-panel");
    panels.forEach(p => p.classList.remove("active"));
    const fallbackPanel = document.getElementById(`${fallbackView}-view`);
    if (fallbackPanel) fallbackPanel.classList.add("active");
    
    const links = document.querySelectorAll(".nav-link");
    links.forEach(l => l.classList.remove("active"));
    const fallbackLink = document.getElementById(`link-${fallbackView}`);
    if (fallbackLink) fallbackLink.classList.add("active");
    
    window.location.hash = fallbackView;
    return;
  }

  // Auto collapse mobile menu if open
  const navMenu = document.getElementById("nav-links");
  if (navMenu && window.innerWidth <= 1024) {
    navMenu.style.display = "none";
  }

  // Hide all panels
  const panels = document.querySelectorAll(".view-panel");
  panels.forEach(p => p.classList.remove("active"));
  
  // Deactivate all links
  const links = document.querySelectorAll(".nav-link");
  links.forEach(l => l.classList.remove("active"));

  const targetPanel = document.getElementById(`${viewName}-view`);
  if (targetPanel) {
    targetPanel.classList.add("active");
    window.location.hash = viewName;
  } else {
    const homePanel = document.getElementById('home-view');
    if (homePanel) {
      homePanel.classList.add("active");
      window.location.hash = 'home';
    }
  }
  
  // Activate target nav link
  const targetLink = document.getElementById(`link-${viewName}`);
  if (targetLink) {
    targetLink.classList.add("active");
  }

  // Pre-fill wizard inputs on enter (if logged in)
  if (viewName === 'wizard' && currentUser) {
    const wizNameField = document.getElementById("wiz-name");
    const wizEmailField = document.getElementById("wiz-email");
    if (wizNameField && wizEmailField) {
      if (!wizNameField.value) wizNameField.value = currentUser.name;
      if (!wizEmailField.value) wizEmailField.value = currentUser.email;
    }
  }
  
  if (viewName === 'dashboard') {
    try {
      const negoRes = await fetch("listings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_negotiations" })
      });
      const negoData = await negoRes.json();
      
      const notesRes = await fetch("listings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_notes" })
      });
      const notesData = await notesRes.json();

      if (negoData.success && notesData.success) {
        negotiationLogs = negoData.negotiations || [];
        notesList = notesData.notes || [];
      }
    } catch (e) {
      console.error("Failed to sync database on dashboard view:", e);
    }
    renderDashboard();
  }
  
  if (viewName === 'contact') {
    const contactForm = document.getElementById("main-contact-form");
    const successMsg = document.getElementById("contact-success-msg");
    if (contactForm && successMsg) {
      contactForm.style.display = "block";
      successMsg.style.display = "none";
      contactForm.reset();
    }
  }
  
  // Scroll to top
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleMobileMenu() {
  const navMenu = document.getElementById("nav-links");
  if (navMenu.style.display === "flex") {
    navMenu.style.display = "none";
  } else {
    navMenu.style.display = "flex";
    navMenu.style.flexDirection = "column";
    navMenu.style.position = "absolute";
    navMenu.style.top = "80px";
    navMenu.style.left = "0";
    navMenu.style.width = "100%";
    navMenu.style.backgroundColor = "rgba(255, 255, 255, 0.98)";
    navMenu.style.padding = "24px";
    navMenu.style.borderBottom = "1px solid var(--border-color)";
    navMenu.style.gap = "16px";
    navMenu.style.zIndex = "999";
  }
}

// ==========================================
// MARKETPLACE INTERACTIVITY
// ==========================================

// Render listings to the screen
function renderNotes() {
  const container = document.getElementById("listings-container");
  if (!container) return;
  
  container.innerHTML = "";
  
  if (notesList.length === 0) {
    renderEmptyState();
    return;
  }
  
  notesList.forEach(note => {
    // Calculate values
    const calculatedYield = calculateYield(note.price, note.payment, note.term).toFixed(1);
    
    // Count docs
    const docKeys = Object.keys(note.docs);
    const docsPresent = docKeys.filter(k => note.docs[k]).length;
    const docsTotal = docKeys.length;
    
    const card = document.createElement("div");
    card.className = "note-card";
    if (note.id === recentlySubmittedNoteId) {
      card.style.borderColor = "var(--primary)";
      card.style.boxShadow = "var(--glow-shadow-blue)";
    }
    
    card.innerHTML = `
      <div class="note-card-header">
        <div>
          <div class="note-location">${note.address.split(',')[1].trim()}, ${note.address.split(',')[2].trim().split(' ')[0]}</div>
          <div class="note-type">${note.type} • ${note.address.split(',')[0]}</div>
        </div>
        <span class="note-badge ${note.status}">
          ${note.status.replace('-', ' ')}
        </span>
      </div>
      
      <div class="note-metrics">
        <div class="metric-box">
          <span class="metric-label">UPB</span>
          <span class="metric-value">$${note.upb.toLocaleString()}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Asking Price</span>
          <span class="metric-value highlight">$${note.price.toLocaleString()}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Interest Rate</span>
          <span class="metric-value">${note.rate}%</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Yield (IRR)</span>
          <span class="metric-value highlight" style="color: var(--accent-blue);">${calculatedYield}%</span>
        </div>
      </div>
      
      <div class="note-docs-status">
        <div class="doc-dots">
          <span class="doc-dot ${note.docs.note ? 'active' : ''}" data-tooltip="Original Promissory Note"></span>
          <span class="doc-dot ${note.docs.deed ? 'active' : ''}" data-tooltip="Mortgage / Deed of Trust"></span>
          <span class="doc-dot ${note.docs.title ? 'active' : ''}" data-tooltip="Title Insurance Policy"></span>
          <span class="doc-dot ${note.docs.history ? 'active' : ''}" data-tooltip="Payment Ledgers History"></span>
        </div>
        <span class="docs-count-text">${docsPresent}/${docsTotal} Files Verified</span>
      </div>
      
      <div class="note-card-actions">
        <button class="btn btn-secondary btn-sm" onclick="openDetailModal(${note.id})">Details</button>
        <button class="btn btn-primary btn-sm" onclick="openBiddingModal(${note.id})">Make Offer</button>
      </div>
    `;
    
    container.appendChild(card);
  });
  
  document.getElementById("notes-count-display").innerText = notesList.length;
}

function renderEmptyState() {
  const container = document.getElementById("listings-container");
  container.innerHTML = `
    <div class="no-results">
      <div class="no-results-icon">🔍</div>
      <h3>No Listings Match Your Filters</h3>
      <p style="color: var(--text-muted); margin-top: 8px;">Try adjusting your sliders or resetting your filters to view more assets.</p>
    </div>
  `;
  document.getElementById("notes-count-display").innerText = "0";
}

// Range Sliders
function updatePriceSlider(val) {
  document.getElementById("price-slider-display").innerText = `$${parseInt(val).toLocaleString()}`;
  filterNotes();
}

function updateYieldSlider(val) {
  document.getElementById("yield-slider-display").innerText = `${parseFloat(val).toFixed(1)}%`;
  filterNotes();
}

// Reset filters
function resetFilters() {
  document.getElementById("search-state").value = "";
  document.getElementById("filter-status").value = "all";
  document.getElementById("filter-type").value = "all";
  
  document.getElementById("filter-price").value = 600000;
  document.getElementById("price-slider-display").innerText = "$600,000";
  
  document.getElementById("filter-yield").value = 4.0;
  document.getElementById("yield-slider-display").innerText = "4.0%";
  
  initNotes();
}

// Search and Filter Logic
function filterNotes() {
  const stateQuery = document.getElementById("search-state").value.toLowerCase();
  const statusFilter = document.getElementById("filter-status").value;
  const typeFilter = document.getElementById("filter-type").value;
  const maxPrice = parseFloat(document.getElementById("filter-price").value);
  const minYield = parseFloat(document.getElementById("filter-yield").value);
  
  // Load base list from storage
  const baseList = JSON.parse(localStorage.getItem("nc_notes")) || PRELOADED_NOTES;
  
  notesList = baseList.filter(note => {
    // 1. State search
    const matchesState = note.state.toLowerCase().includes(stateQuery) || 
                         note.stateCode.toLowerCase().includes(stateQuery) ||
                         note.address.toLowerCase().includes(stateQuery);
    
    // 2. Status filter
    const matchesStatus = (statusFilter === "all") || (note.status === statusFilter);
    
    // 3. Property Type filter
    const matchesType = (typeFilter === "all") || (note.type === typeFilter);
    
    // 4. Max Price filter
    const matchesPrice = note.price <= maxPrice;
    
    // 5. Min Yield filter
    const noteYield = calculateYield(note.price, note.payment, note.term);
    const matchesYield = noteYield >= minYield;
    
    return matchesState && matchesStatus && matchesType && matchesPrice && matchesYield;
  });
  
  renderNotes();
}

// ==========================================
// MODAL WORKFLOWS
// ==========================================
function openDetailModal(noteId) {
  const note = notesList.find(n => n.id === noteId);
  if (!note) return;
  
  const calcYield = calculateYield(note.price, note.payment, note.term).toFixed(1);
  
  document.getElementById("det-headline").innerText = `Mortgage Note - ${note.address.split(',')[0]}`;
  
  const badge = document.getElementById("det-badge");
  badge.className = `note-badge ${note.status}`;
  badge.innerText = note.status.replace('-', ' ');
  
  document.getElementById("det-upb").innerText = `$${note.upb.toLocaleString()}`;
  document.getElementById("det-price").innerText = `$${note.price.toLocaleString()}`;
  document.getElementById("det-rate").innerText = `${note.rate}%`;
  document.getElementById("det-yield").innerText = `${calcYield}%`;
  
  // Populate checklist
  const docsList = document.getElementById("det-docs-list");
  docsList.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(0,0,0,0.05); padding-bottom: 8px;">
      <span>1. Promissory Note</span>
      <span style="font-weight: 700; color: ${note.docs.note ? 'var(--color-performing)' : 'var(--color-danger)'};">
        ${note.docs.note ? '✓ Verified Complete' : '⚠ Missing Record'}
      </span>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(0,0,0,0.05); padding-bottom: 8px;">
      <span>2. Mortgage / Deed of Trust</span>
      <span style="font-weight: 700; color: ${note.docs.deed ? 'var(--color-performing)' : 'var(--color-danger)'};">
        ${note.docs.deed ? '✓ Recorded &amp; Filed' : '⚠ Missing Record'}
      </span>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(0,0,0,0.05); padding-bottom: 8px;">
      <span>3. Title Insurance Policy</span>
      <span style="font-weight: 700; color: ${note.docs.title ? 'var(--color-performing)' : 'var(--color-danger)'};">
        ${note.docs.title ? '✓ Active Coverage' : '⚠ Missing Record'}
      </span>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 8px;">
      <span>4. Payment Ledger History</span>
      <span style="font-weight: 700; color: ${note.docs.history ? 'var(--color-performing)' : 'var(--color-danger)'};">
        ${note.docs.history ? '✓ Verified Ledgers' : '⚠ Missing Record'}
      </span>
    </div>
  `;
  
  // Setup Offer button to bridge to Bidding Modal — requires login
  const offerBtn = document.getElementById("det-offer-btn");
  offerBtn.onclick = () => {
    if (!currentUser) {
      closeModal("detail-modal");
      showNotificationToast(
        'Sign In Required',
        'Please sign in or create a free account to submit a purchase offer.',
        null
      );
      openLoginModal();
      return;
    }
    closeModal("detail-modal");
    openBiddingModal(noteId);
  };

  // Setup Analyze button
  const calcBtn = document.getElementById("det-calc-btn");
  if (calcBtn) {
    calcBtn.onclick = () => {
      analyzeNoteInCalculator(noteId);
    };
  }
  
  openModal("detail-modal");
}

function analyzeNoteInCalculator(noteId) {
  const note = notesList.find(n => n.id === noteId);
  if (!note) return;
  
  // Pre-fill inputs
  document.getElementById("calc-upb").value = note.upb;
  document.getElementById("calc-rate").value = note.rate;
  document.getElementById("calc-term").value = note.term;
  document.getElementById("calc-payment").value = note.payment || Math.round(note.upb * 0.007);
  document.getElementById("calc-purchase-price").value = note.price;
  
  // Set default solve mode to yield (to show yield metrics of asking price)
  setSolveMode('yield'); 
  
  // Switch view to calculator
  switchView('calculator');
  
  // Close any active modal
  closeModal('detail-modal');
  
  showNotificationToast(
    'Analyzer Loaded',
    `Mortgage note details successfully loaded into analyzer.`,
    null
  );
}

function closeBiddingModal() {
  closeModal('bidding-modal');
  activeNegotiationLog = null;
  if (chatPollInterval) {
    clearInterval(chatPollInterval);
    chatPollInterval = null;
  }
  
  if (activeBiddingNote) {
    const userRole = (currentUser && currentUser.role) ? currentUser.role : 'User';
    const userName = (currentUser && currentUser.name) ? currentUser.name : 'Guest';
    const emailSubject = `[NoteCentral Chat] Session Paused/Closed - ${activeBiddingNote.address.split(',')[0]}`;
    const bodyText = `The active chat session for note "${activeBiddingNote.address}" was closed/paused:
 
User: ${userName} (${userRole})
Email: ${currentUser ? currentUser.email : 'N/A'}
 
You can review the full conversation history in the Admin Console.`;
    
    sendEmailNotification('chat_closed', emailSubject, bodyText);
  }
}

async function openBiddingModal(noteId, logId = null) {
  // Fetch latest negotiations from server first
  try {
    const negoRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const negoData = await negoRes.json();
    if (negoData.success) {
      negotiationLogs = negoData.negotiations || [];
    }
  } catch (e) {
    console.error("Failed to sync negotiations on modal open:", e);
  }

  // Require login to submit offers
  if (!currentUser) {
    showNotificationToast(
      'Sign In Required',
      'Please sign in or create a free account to submit a purchase offer.',
      null
    );
    openLoginModal();
    return;
  }
  
  let existingLog = null;
  
  if (logId) {
    existingLog = negotiationLogs.find(l => l.id == logId || l.transactionId == logId);
  } else if (noteId) {
    const userEmail = currentUser ? currentUser.email : "guest@example.com";
    existingLog = negotiationLogs.find(l => l.note.id === noteId && l.buyerEmail === userEmail);
  }
  
  const note = existingLog ? existingLog.note : notesList.find(n => n.id === noteId);
  if (!note) return;
  activeBiddingNote = note;
  activeNegotiationLog = existingLog;
  
  if (chatPollInterval) {
    clearInterval(chatPollInterval);
    chatPollInterval = null;
  }
  if (existingLog) {
    chatPollInterval = setInterval(async () => {
      await pollChatUpdates(existingLog.id);
    }, 4000);
  }
  
  const container = document.getElementById("chat-messages-container");
  container.innerHTML = "";
  
  const inputPrefix = document.getElementById("bid-input-prefix");
  const inputEl = document.getElementById("user-bid-input");
  const badgeEl = document.getElementById("chat-status-badge");
  const subheadingEl = document.getElementById("bid-subheading");
  
  if (badgeEl) badgeEl.style.display = "inline-block";
  
  if (existingLog) {
    // Load and render history
    existingLog.history.forEach(msg => {
      const bubble = document.createElement("div");
      
      let bubbleClass = "broker";
      if (msg.sender === 'System') {
        bubble.className = "message-bubble system-alert";
        bubble.style.backgroundColor = 'transparent';
        bubble.style.border = '1px dashed var(--border-color)';
        bubble.style.color = 'var(--text-secondary)';
        bubble.style.fontSize = '0.78rem';
        bubble.style.textAlign = 'center';
        bubble.style.margin = '8px auto';
        bubble.style.padding = '6px 12px';
        bubble.style.width = '100%';
        bubble.style.borderRadius = 'var(--radius-sm)';
        bubble.innerHTML = `${msg.text}`;
        container.appendChild(bubble);
        return;
      }
      
      const isBuyer = (currentUser && currentUser.email === existingLog.buyerEmail);
      const isMyMsg = (msg.sender === 'Buyer' && isBuyer) || (msg.sender === 'Seller' && !isBuyer);
      if (isMyMsg) {
        bubbleClass = "user";
      }
      
      const senderLabel = msg.sender === 'System' ? 'System' : msg.sender;
      bubble.className = `message-bubble ${bubbleClass}`;
      bubble.innerHTML = `
        ${msg.text}
        <span class="message-meta">${senderLabel} • Just now</span>
      `;
      container.appendChild(bubble);
    });
    
    // Configure input state: Direct chat is always active immediately
    if (badgeEl) {
      badgeEl.className = "portal-status-badge active";
      badgeEl.innerText = "Direct Chat Live";
    }
    if (subheadingEl) subheadingEl.innerText = `Connected directly with the seller for ${note.address.split(',')[0]}.`;
    
    inputEl.type = "text";
    inputEl.disabled = false;
    inputEl.placeholder = "Type message directly to Note Seller...";
    if (inputPrefix) inputPrefix.style.display = "none";
    
    inputEl.value = "";
  } else {
    // Initial offer state
    if (badgeEl) {
      badgeEl.className = "portal-status-badge pending";
      badgeEl.innerText = "Submit Bid";
    }
    if (subheadingEl) subheadingEl.innerText = `Submit your initial purchase offer on the note asset.`;
    
    inputEl.type = "number";
    inputEl.disabled = false;
    inputEl.placeholder = "Enter bid amount...";
    if (inputPrefix) inputPrefix.style.display = "inline";
    inputEl.value = note.price - 5000;
    
    // Initialize initial greeting bubble
    const greetBubble = document.createElement("div");
    greetBubble.className = "message-bubble broker";
    greetBubble.innerHTML = `
      Hello! I'm the Deal Manager assigned to this note. Submit your offer amount and I'll request immediate verification from the seller.
      <span class="message-meta">Deal Broker • Just now</span>
    `;
    container.appendChild(greetBubble);
  }
  
  openModal("bidding-modal");
  
  // Auto scroll to bottom
  setTimeout(() => {
    container.scrollTop = container.scrollHeight;
  }, 100);
}

async function pollChatUpdates(logId) {
  try {
    const res = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const data = await res.json();
    if (!data.success || !data.negotiations) return;

    const updatedLog = data.negotiations.find(l => l.id == logId || l.transactionId == logId);
    if (!updatedLog) return;

    // Check if chat modal is still open
    const modal = document.getElementById("bidding-modal");
    if (!modal || !modal.classList.contains("active")) return;

    const container = document.getElementById("chat-messages-container");
    if (!container) return;

    const currentCount = container.querySelectorAll(".message-bubble").length;
    const serverCount  = updatedLog.history.length;

    // Only re-render if server has NEW messages (strictly more than what's in DOM)
    // This means the OTHER party sent something — update the chat
    if (serverCount > currentCount) {
      // Sync global state
      negotiationLogs = data.negotiations;
      activeNegotiationLog = updatedLog;

      // Re-render all messages cleanly
      container.innerHTML = "";
      const isBuyer = (currentUser && currentUser.email === updatedLog.buyerEmail);

      updatedLog.history.forEach(msg => {
        const bubble = document.createElement("div");
        if (msg.sender === 'System') {
          bubble.className = "message-bubble system-alert";
          bubble.style.cssText = "background:transparent;border:1px dashed var(--border-color);color:var(--text-secondary);font-size:0.78rem;text-align:center;margin:8px auto;padding:6px 12px;width:100%;border-radius:var(--radius-sm);box-sizing:border-box;";
          bubble.textContent = msg.text;
          container.appendChild(bubble);
          return;
        }
        const isMyMsg = (msg.sender === 'Buyer' && isBuyer) || (msg.sender === 'Seller' && !isBuyer);
        bubble.className = `message-bubble ${isMyMsg ? "user" : "broker"}`;
        bubble.innerHTML = `${msg.text}<span class="message-meta">${msg.sender} &bull; received</span>`;
        container.appendChild(bubble);
      });
      container.scrollTop = container.scrollHeight;
    }
  } catch (err) {
    console.error("Chat poll error:", err);
  }
}

// ==========================================
// CHAT MESSAGE CONTENT FILTER
// ==========================================
// Blocks phone numbers and email addresses from being shared in buyer-seller chat
function sanitizeChatMessage(text) {
  const trimmedText = (text || '').trim();
  if (!trimmedText) return null;

  const emailPattern = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi;
  const phonePattern = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3}[\s.-]?\d{4}/g;
  const urlPattern = /(?:https?:\/\/|www\.)\S+/gi;

  if (emailPattern.test(trimmedText) || phonePattern.test(trimmedText) || urlPattern.test(trimmedText)) {
    return null;
  }

  return trimmedText;
}

async function sendBiddingMsg() {
  const inputEl = document.getElementById("user-bid-input");
  const inputPrefix = document.getElementById("bid-input-prefix");
  const valueStr = inputEl.value.trim();
  if (!valueStr) return;
  
  const container = document.getElementById("chat-messages-container");
  const userEmail = currentUser ? currentUser.email : "guest@example.com";
  
  // Check if there is an existing log
  let existingLog = activeNegotiationLog;
  
  if (existingLog) {
    // 1. Direct chat mode (always active)
    
    const isBuyer = (currentUser && currentUser.email === existingLog.buyerEmail);
    const senderRole = isBuyer ? 'Buyer' : 'Seller';
    
    // Filter contact info from chat messages
    const sanitized = sanitizeChatMessage(valueStr);
    if (sanitized === null) {
      showNotificationToast(
        'Message Blocked',
        'Sharing phone numbers or email addresses is not allowed in the chat. All communication must remain on the NoteCentral platform.',
        null
      );
      return;
    }
    
    // Add user message to history and save to server FIRST
    existingLog.history.push({ sender: senderRole, text: sanitized });
    const saved = await saveNegotiationsToServer();
    
    if (!saved) {
      // Remove the failed message from history
      existingLog.history.pop();
      showNotificationToast('Save Error', 'Could not save your message. Please check your connection and try again.', null);
      return;
    }

    // Only render after confirmed save
    const userMsg = document.createElement("div");
    userMsg.className = "message-bubble user";
    userMsg.innerHTML = `
      ${sanitized}
      <span class="message-meta">${senderRole} • Just now</span>
    `;
    container.appendChild(userMsg);
    container.scrollTop = container.scrollHeight;
    inputEl.value = "";
    
    // Add system notice to history
    const targetLabel = (senderRole === 'Buyer') ? 'Seller' : 'Buyer';
    const systemNoticeText = `Secure notification email sent to ${targetLabel} and Admin.`;
    existingLog.history.push({ sender: 'System', text: systemNoticeText });
    await saveNegotiationsToServer();

    const systemAlert = document.createElement("div");
    systemAlert.className = "message-bubble system-alert";
    systemAlert.style.cssText = 'background:transparent; border:1px dashed var(--border-color); color:var(--text-secondary); font-size:0.78rem; text-align:center; margin:8px auto; padding:6px 12px; width:100%; border-radius:var(--radius-sm);';
    systemAlert.innerHTML = systemNoticeText;
    container.appendChild(systemAlert);
    container.scrollTop = container.scrollHeight;

    // Send email notifications in background
    const buyerName = currentUser ? currentUser.name : "Buyer";
    const userMsgTranscript = `A new message was posted in the negotiation chat:\n\nAsset: ${existingLog.note.address}\nSender: ${senderRole} (${buyerName})\nMessage: "${sanitized}"\n\nLog into the Admin Console to view the full conversation history.`;
    sendEmailNotification('chat_message', `[NoteCentral Chat] ${senderRole}: ${sanitized.substring(0, 45)}...`, userMsgTranscript);

    const recipientEmail = (senderRole === 'Buyer') ? existingLog.note.submitterEmail : existingLog.buyerEmail;
    const recipientName = (senderRole === 'Buyer') ? (existingLog.note.submitterName || 'Seller') : existingLog.buyerName;
    if (recipientEmail) {
      const partyMsgTranscript = `Hello ${recipientName},\n\nA new message was posted in your active negotiation chat room for ${existingLog.note.address.split(',')[0]}:\n\nSender: ${senderRole}\nMessage: "${sanitized}"\n\nLog into NoteCentral to view the full chat history and reply directly.`;
      sendEmailNotification('chat_transcript', `NoteCentral Chat: New Message from ${senderRole}`, partyMsgTranscript, recipientEmail);
    }

    // Start polling if not already running
    if (!chatPollInterval) {
      chatPollInterval = setInterval(async () => {
        await pollChatUpdates(existingLog.id);
      }, 4000);
    }
    
  } else {
    // 2. Initial offer mode
    const bidAmount = parseFloat(valueStr);
    if (isNaN(bidAmount) || bidAmount <= 0) return;
    
    // Add user message bubble
    const userMsg = document.createElement("div");
    userMsg.className = "message-bubble user";
    userMsg.innerHTML = `
      I would like to submit an offer of $${bidAmount.toLocaleString()} to purchase this note.
      <span class="message-meta">Buyer • Just now</span>
    `;
    container.appendChild(userMsg);
    container.scrollTop = container.scrollHeight;
    
    // Create the new log immediately
    const initialHistory = [
      { sender: 'Deal Broker', text: `Hello! I'm the NoteCentral deal manager assigned to ${activeBiddingNote.address.split(',')[0]}. Submit your offer amount and I'll forward it to the note seller instantly.` },
      { sender: 'Buyer', text: `I would like to submit an offer of $${bidAmount.toLocaleString()} to purchase this note.` }
    ];
    
    const newLog = {
      id: activeBiddingNote.id + '_' + userEmail,
      transactionId: `${Date.now()}${Math.floor(Math.random() * 10000)}`,
      note: { ...activeBiddingNote },
      buyerName: currentUser ? currentUser.name : "Guest Buyer",
      buyerEmail: userEmail,
      currentBid: bidAmount,
      history: initialHistory,
      timestamp: new Date().toLocaleString(),
      chatApproved: true,
      cutoffDate: 'Not Set',
      closingDate: 'Not Set',
      effectiveDate: 'Not Set'
    };
    
    negotiationLogs.unshift(newLog);
    saveNegotiationsToServer();
    activeNegotiationLog = newLog;
    
    inputEl.value = "";
    inputEl.type = "text";
    inputEl.disabled = false;
    inputEl.placeholder = "Type message directly to Note Seller...";
    if (inputPrefix) inputPrefix.style.display = "none";
    
    const badgeEl = document.getElementById("chat-status-badge");
    if (badgeEl) {
      badgeEl.className = "portal-status-badge active";
      badgeEl.innerText = "Direct Chat Live";
    }
    
    // Render broker response
    const brokerMsg = document.createElement("div");
    brokerMsg.className = "message-bubble broker";
    const reply = `Thank you for your initial bid of $${bidAmount.toLocaleString()}. Your offer has been submitted and direct chat with the seller is now active. You can type messages below to chat.`;
    brokerMsg.innerHTML = `
      ${reply}
      <span class="message-meta">Deal Broker • Just now</span>
    `;
    container.appendChild(brokerMsg);
    container.scrollTop = container.scrollHeight;
    
    // Add broker message to history
    newLog.history.push({ sender: 'Deal Broker', text: reply });
    
    const systemNoticeText = `Secure notification email sent to Seller and Admin.`;
    newLog.history.push({ sender: 'System', text: systemNoticeText });
    saveNegotiationsToServer();

    const systemAlert = document.createElement("div");
    systemAlert.className = "message-bubble system-alert";
    systemAlert.style.backgroundColor = 'transparent';
    systemAlert.style.border = '1px dashed var(--border-color)';
    systemAlert.style.color = 'var(--text-secondary)';
    systemAlert.style.fontSize = '0.78rem';
    systemAlert.style.textAlign = 'center';
    systemAlert.style.margin = '8px auto';
    systemAlert.style.padding = '6px 12px';
    systemAlert.style.width = '100%';
    systemAlert.style.borderRadius = 'var(--radius-sm)';
    systemAlert.innerHTML = systemNoticeText;
    container.appendChild(systemAlert);
    container.scrollTop = container.scrollHeight;

    // Start polling for this newly created chat session
    if (chatPollInterval) {
      clearInterval(chatPollInterval);
    }
    chatPollInterval = setInterval(async () => {
      await pollChatUpdates(newLog.id);
    }, 4000);
    
    // Send email alert to Admin
    const bodyText = `A buyer has placed an offer on a note:
    
Asset Address: ${activeBiddingNote.address}
Property Type: ${activeBiddingNote.type}
Note Status: ${activeBiddingNote.status}
UPB: $${activeBiddingNote.upb.toLocaleString()}
Asking Price: $${activeBiddingNote.price.toLocaleString()}

Submitted Bid/Offer: $${bidAmount.toLocaleString()}
Calculated Yield at Offer: ${calculateYield(bidAmount, activeBiddingNote.payment, activeBiddingNote.term).toFixed(1)}%

Status: Direct buyer-seller chat has been automatically authorized. Log into the Admin Console to view the live conversation transcript.`;
    
    sendEmailNotification('bid', `New Purchase Offer of $${bidAmount.toLocaleString()} on ${activeBiddingNote.address.split(',')[0]}`, bodyText);
    
    // Buyer confirmation email
    const buyerName = currentUser ? currentUser.name : "Guest Buyer";
    const customerSubject = `NoteCentral: Offer Logged on ${activeBiddingNote.address.split(',')[0]}`;
    const customerBodyText = `Hello ${buyerName},
 
We have received and logged your purchase offer on NoteCentral:
 
Offer Parameters:
- Address: ${activeBiddingNote.address}
- Asking Price: $${activeBiddingNote.price.toLocaleString()}
- Your Bid/Offer: $${bidAmount.toLocaleString()}
 
Direct chat has been automatically authorized. You can now chat directly with the seller in the negotiation portal.`;

    sendEmailNotification('bid_confirm', customerSubject, customerBodyText, userEmail);

    // Seller alert email
    if (activeBiddingNote.submitterEmail) {
      const sellerSubject = `NoteCentral: New Offer and Chat Initiated on ${activeBiddingNote.address.split(',')[0]}`;
      const sellerBodyText = `Hello ${activeBiddingNote.submitterName || 'Seller'},
 
A buyer has submitted a purchase offer and initiated a direct negotiation chat room on your listed note opportunity:
 
Offer Parameters:
- Asset Address: ${activeBiddingNote.address}
- Asking Price: $${activeBiddingNote.price.toLocaleString()}
- Buyer's Offer: $${bidAmount.toLocaleString()}
 
Direct chat is active! Log into your NoteCentral dashboard to chat directly with the buyer and respond to the offer.`;
 
      sendEmailNotification('seller_offer_alert', sellerSubject, sellerBodyText, activeBiddingNote.submitterEmail);
    }
  }
}

function openModal(modalId) {
  document.getElementById(modalId).classList.add("active");
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.remove("active");
}

// ==========================================
// CALCULATOR INTERACTIVITY (Notepilot Style)
// ==========================================
function setSolveMode(mode) {
  currentSolveMode = mode;
  
  const solvePriceTab = document.getElementById("solve-price-tab");
  const solveYieldTab = document.getElementById("solve-yield-tab");
  const priceInput = document.getElementById("input-group-price");
  const yieldInput = document.getElementById("input-group-yield");
  const primaryLabel = document.getElementById("result-primary-label");
  const secondaryLabel = document.getElementById("result-secondary-label");
  
  if (mode === 'price') {
    solvePriceTab.classList.add("active");
    solveYieldTab.classList.remove("active");
    
    priceInput.style.display = "none";
    yieldInput.style.display = "block";
    
    primaryLabel.innerText = "Calculated Purchase Price";
    secondaryLabel.innerText = "Discount from UPB";
  } else {
    solvePriceTab.classList.remove("active");
    solveYieldTab.classList.add("active");
    
    priceInput.style.display = "block";
    yieldInput.style.display = "none";
    
    primaryLabel.innerText = "Expected Yield (IRR)";
    secondaryLabel.innerText = "Yield Spread Over Note Rate";
  }
  
  calculateNote();
}

// Standard present value of annuity calculations
function calculateNote() {
  const upb = parseFloat(document.getElementById("calc-upb").value) || 0;
  const rate = parseFloat(document.getElementById("calc-rate").value) || 0;
  const term = parseFloat(document.getElementById("calc-term").value) || 0;
  const payment = parseFloat(document.getElementById("calc-payment").value) || 0;
  
  const primaryValEl = document.getElementById("result-primary-val");
  const secondaryValEl = document.getElementById("result-secondary-val");
  
  let calculatedPrice = 0;
  let calculatedYield = 0;
  
  if (currentSolveMode === 'price') {
    const desiredYield = parseFloat(document.getElementById("calc-desired-yield").value) || 0;
    
    // Solve for Price
    calculatedPrice = calculatePrice(desiredYield, payment, term);
    
    // Bounds check
    if (calculatedPrice > upb * 1.5) calculatedPrice = upb; 
    
    const discount = upb - calculatedPrice;
    
    primaryValEl.innerText = `$${Math.max(0, calculatedPrice).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    secondaryValEl.innerText = `$${discount.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    
    // Update chart visualization
    updateVisualChart(calculatedPrice, upb, payment * term);
  } else {
    const inputPrice = parseFloat(document.getElementById("calc-purchase-price").value) || 0;
    
    // Solve for Yield
    calculatedYield = calculateYield(inputPrice, payment, term);
    const spread = calculatedYield - rate;
    
    primaryValEl.innerText = `${calculatedYield.toFixed(2)}%`;
    secondaryValEl.innerText = `${spread >= 0 ? '+' : ''}${spread.toFixed(2)}%`;
    
    // Update chart visualization
    updateVisualChart(inputPrice, upb, payment * term);
  }
}

// IRR solver: Price = Pmt * (1 - (1 + r)^-n) / r
function calculateYield(price, monthlyPayment, remainingTerm) {
  if (price <= 0 || monthlyPayment <= 0 || remainingTerm <= 0) return 0;
  if (monthlyPayment * remainingTerm <= price) return 0; // No interest yield
  
  let low = 0;
  let high = 2.0; // up to 200% monthly rate
  let tolerance = 0.00001;
  let maxIterations = 100;
  let r = 0.05; 
  
  for (let i = 0; i < maxIterations; i++) {
    let mid = (low + high) / 2;
    let pv = 0;
    if (mid === 0) {
      pv = monthlyPayment * remainingTerm;
    } else {
      pv = monthlyPayment * (1 - Math.pow(1 + mid, -remainingTerm)) / mid;
    }
    
    if (Math.abs(pv - price) < tolerance) {
      r = mid;
      break;
    }
    if (pv > price) {
      low = mid;
    } else {
      high = mid;
    }
    r = mid;
  }
  return r * 12 * 100; 
}

function calculatePrice(desiredYieldPercent, monthlyPayment, remainingTerm) {
  let r = (desiredYieldPercent / 100) / 12; // monthly rate
  if (r <= 0) return monthlyPayment * remainingTerm;
  let price = monthlyPayment * (1 - Math.pow(1 + r, -remainingTerm)) / r;
  return price;
}

// Generate the beautiful CSS/HTML vertical bars dynamic visualization
function updateVisualChart(price, upb, totalCashFlow) {
  const chartWrapper = document.getElementById("chart-bars-wrapper");
  if (!chartWrapper) return;
  
  // Avoid division by zero
  if (totalCashFlow <= 0) totalCashFlow = 100000;
  
  // Percentages relative to total cash flow
  const pricePct = Math.min(100, Math.max(5, (price / totalCashFlow) * 100));
  const profitPct = Math.max(5, 100 - pricePct);
  
  chartWrapper.innerHTML = `
    <!-- Bar 1: Investment -->
    <div class="chart-bar-container">
      <div class="chart-bar" style="height: ${pricePct}%;"></div>
      <div class="chart-bar-tooltip">Investment: $${Math.round(price).toLocaleString()}</div>
      <span style="font-size: 0.8rem; margin-top: 8px; font-weight: 700; color: var(--primary);">Price (${Math.round(pricePct)}%)</span>
    </div>
    
    <!-- Bar 2: Total Return -->
    <div class="chart-bar-container">
      <div class="chart-bar interest" style="height: 100%;"></div>
      <div class="chart-bar-tooltip">Total Return: $${Math.round(totalCashFlow).toLocaleString()}</div>
      <span style="font-size: 0.8rem; margin-top: 8px; font-weight: 700; color: var(--accent-blue);">Total Payout (100%)</span>
    </div>
  `;
}

// ==========================================
// SELL NOTE WIZARD (River City Servicing Style)
// ==========================================
function setupDragAndDrop() {
  const dropZone = document.querySelector(".file-upload-drag");
  if (!dropZone) return;
  
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, preventDefaultEvents, false);
  });
  
  function preventDefaultEvents(e) {
    e.preventDefault();
    e.stopPropagation();
  }
  
  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.style.borderColor = "var(--primary)", false);
  });
  
  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.style.borderColor = "var(--border-color)", false);
  });
  
  dropZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt.files;
    addMockFiles(files);
  });
}

function triggerFileSelect() {
  document.getElementById("wiz-file-input").click();
}

// Attach uploaded files to list
function handleFileSelect(e) {
  const files = e.target.files;
  addMockFiles(files);
}

function addMockFiles(files) {
  const listEl = document.getElementById("wiz-file-list");
  
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    wizardSelectedFiles.push(file);
    
    const fileItem = document.createElement("div");
    fileItem.className = "file-item";
    fileItem.innerHTML = `
      <span>📄 ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)</span>
      <span class="file-remove" onclick="removeMockFile(${wizardSelectedFiles.length - 1}, this)">&times;</span>
    `;
    listEl.appendChild(fileItem);
  }
}

function removeMockFile(index, element) {
  wizardSelectedFiles[index] = null;
  element.parentElement.remove();
}

function wizardStepNext() {
  if (wizardCurrentStep === 1) {
    // Validate Step 1
    const name = document.getElementById("wiz-name").value;
    const email = document.getElementById("wiz-email").value;
    if (!name || !email) {
      alert("Please complete all required fields.");
      return;
    }
    transitionWizardStep(2);
  } else if (wizardCurrentStep === 2) {
    // Validate Step 2
    const state = document.getElementById("wiz-state").value;
    const upb = document.getElementById("wiz-upb").value;
    if (!state || !upb) {
      alert("Please enter the property state and UPB.");
      return;
    }
    transitionWizardStep(3);
  } else if (wizardCurrentStep === 3) {
    // Finish submission and display success screen
    submitNoteOpportunity();
  }
}

function wizardStepBack() {
  if (wizardCurrentStep > 1) {
    transitionWizardStep(wizardCurrentStep - 1);
  }
}

function transitionWizardStep(step) {
  // Hide current section
  document.getElementById(`wizard-step-${wizardCurrentStep}`).classList.remove("active");
  document.getElementById(`step-dot-${wizardCurrentStep}`).classList.remove("active");
  
  if (step < wizardCurrentStep) {
    // Removing completion
    document.getElementById(`step-dot-${wizardCurrentStep}`).classList.remove("completed");
  } else {
    // Adding completion to previous step
    document.getElementById(`step-dot-${wizardCurrentStep}`).classList.add("completed");
  }
  
  // Set active step
  wizardCurrentStep = step;
  document.getElementById(`wizard-step-${wizardCurrentStep}`).classList.add("active");
  document.getElementById(`step-dot-${wizardCurrentStep}`).classList.add("active");
  
  // Progress Bar Width
  const progressPct = ((wizardCurrentStep - 1) / 3) * 100;
  document.getElementById("wizard-progress-bar").style.width = `${progressPct}%`;
  
  // Adjust control buttons
  const prevBtn = document.getElementById("wiz-prev-btn");
  const nextBtn = document.getElementById("wiz-next-btn");
  
  if (wizardCurrentStep === 1) {
    prevBtn.style.visibility = "hidden";
  } else {
    prevBtn.style.visibility = "visible";
  }
  
  if (wizardCurrentStep === 3) {
    nextBtn.innerText = "Submit & Publish Listing";
  } else if (wizardCurrentStep === 4) {
    document.getElementById("wiz-actions-panel").style.display = "none";
    document.getElementById(`step-dot-3`).classList.add("completed");
    document.getElementById(`step-dot-4`).classList.add("completed");
  } else {
    nextBtn.innerText = "Next";
  }
}

async function submitNoteOpportunity() {
  // Extract data
  const name = document.getElementById("wiz-name").value;
  const email = document.getElementById("wiz-email").value;
  const state = document.getElementById("wiz-state").value;
  const propType = document.getElementById("wiz-prop-type").value;
  const status = document.getElementById("wiz-status").value;
  const upb = parseFloat(document.getElementById("wiz-upb").value) || 100000;
  const rate = parseFloat(document.getElementById("wiz-rate").value) || 8.0;
  const payment = parseFloat(document.getElementById("wiz-payment").value) || 733;
  const askingPrice = parseFloat(document.getElementById("wiz-asking").value) || 85000;
  const term = parseFloat(document.getElementById("wiz-term").value) || 300;
  
  // Generate code from state name
  let stateCode = "US";
  if (state.length === 2) {
    stateCode = state.toUpperCase();
  } else {
    stateCode = state.slice(0, 2).toUpperCase();
  }
  
  // Document status based on files uploaded
  const hasFiles = wizardSelectedFiles.filter(f => f !== null).length > 0;
  const docs = {
    note: true, // Promissory note is always generated
    deed: hasFiles,
    title: hasFiles,
    history: true
  };
  
  const newNoteId = Date.now();
  recentlySubmittedNoteId = newNoteId;
  
  const newNote = {
    id: newNoteId,
    state: state,
    stateCode: stateCode,
    address: `100 Submitter Dr, ${state}, ${stateCode} 99999`,
    type: propType,
    status: status,
    upb: upb,
    rate: rate,
    term: term,
    payment: payment,
    price: askingPrice,
    ltv: 70, // mock LTV
    docs: docs,
    submitterName: name,
    submitterEmail: email
  };
  
  // All user submissions are directly published live (bypassing admin approval queue)
  notesList.unshift(newNote);
  saveNotesToServer();
  renderNotes();
  if (currentUser) {
    renderDashboard();
  }
  
  // Update wizard step 4 messages dynamically to reflect instant live publishing
  const successTitleEl = document.querySelector("#wizard-step-4 h3");
  const successMsgEl = document.getElementById("wizard-success-msg");
  const successBtnGroup = document.querySelector("#wizard-step-4 .success-btn-group");
  
  successTitleEl.innerText = "Note Successfully Listed!";
  successMsgEl.innerText = "Your mortgage note listing has been published instantly. It is now visible live in the public marketplace.";
  successBtnGroup.innerHTML = `
    <button type="button" class="btn btn-primary" onclick="goToListedNote()">View in Marketplace</button>
    <button type="button" class="btn btn-secondary" onclick="restartWizard()">List Another Note</button>
  `;

  // Transition to success screen
  transitionWizardStep(4);
  
  // Trigger email notification
  const bodyText = `A user has listed a new mortgage note opportunity:
  
Submitter Profile:
- Name: ${name}
- Email: ${email}
- Industry Role: ${document.getElementById("wiz-role").value}
- Direct Admin Publish: Yes (Live)

Note Core Parameters:
- Property Address: 100 Submitter Dr, ${state}, ${stateCode} 99999
- Property Type: ${propType}
- Note status: ${status}
- Unpaid Principal Balance (UPB): $${upb.toLocaleString()}
- Note Interest Rate: ${rate}%
- Monthly Payment: $${payment.toLocaleString()}
- Asking Price: $${askingPrice.toLocaleString()}
- Remaining Term: ${term} months
- Collateral Docs Present: ${hasFiles ? 'Yes' : 'No'}`;

  // Convert uploaded files to base64
  const filePromises = wizardSelectedFiles.filter(f => f !== null).map(file => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = function(e) {
        const base64Data = e.target.result.split(',')[1];
        resolve({
          filename: file.name,
          content: base64Data
        });
      };
      reader.readAsDataURL(file);
    });
  });
  
  const base64Files = await Promise.all(filePromises);

  sendEmailNotification('submit', `New Mortgage Note Opportunity Listed - ${state}`, bodyText, null, base64Files.length > 0 ? base64Files : null);
  
  // Customer confirmation email
  const customerSubject = `Your Note is Now Live on NoteCentral - ${state}`;
  const customerBodyText = `Hello ${name},

Great news! Your mortgage note opportunity has been published live on NoteCentral.

Note Details:
- Address: 100 Submitter Dr, ${state}, ${stateCode} 99999
- UPB: $${upb.toLocaleString()}
- Asking Price: $${askingPrice.toLocaleString()}
- Status: Published Live ✓

Your listing is now visible to all registered buyers in the NoteCentral marketplace. You will be notified by email as soon as a buyer submits an offer or requests direct communication.`;

  sendEmailNotification('submit_confirm', customerSubject, customerBodyText, email, base64Files.length > 0 ? base64Files : null);
}

function goToListedNote() {
  switchView('marketplace');
  
  // Find card and scroll it into view, flashing it
  setTimeout(() => {
    const container = document.getElementById("listings-container");
    if (container && container.firstElementChild) {
      container.firstElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
      
      // Remove glow after 3 seconds
      setTimeout(() => {
        recentlySubmittedNoteId = null;
        renderNotes();
      }, 3000);
    }
  }, 350);
}

function restartWizard() {
  document.getElementById("wizard-form").reset();
  document.getElementById("wiz-file-list").innerHTML = "";
  wizardSelectedFiles = [];
  document.getElementById("wiz-actions-panel").style.display = "flex";
  
  // Reset Step dots
  document.querySelectorAll(".progress-step").forEach(d => {
    d.classList.remove("active", "completed");
  });
  
  transitionWizardStep(1);
}

// ==========================================
// CONTACT & MISC FORM INTERACTION
// ==========================================
function handleContactSubmit(e) {
  e.preventDefault();
  
  const name = document.getElementById("contact-name").value;
  const email = document.getElementById("contact-email").value;
  const phone = document.getElementById("contact-phone").value || 'Not provided';
  const msg = document.getElementById("contact-msg").value;
  
  document.getElementById("main-contact-form").style.display = "none";
  document.getElementById("contact-success-msg").style.display = "block";
  
  // Trigger email notification
  const bodyText = `A user has submitted the contact form with details:
  
Name: ${name}
Email: ${email}
Phone: ${phone}

Message:
${msg}`;
  
  sendEmailNotification('contact', `New Contact Inquiry from ${name}`, bodyText);
}

// ==========================================
// EMAIL NOTIFICATION DISPATCHER & TOAST SYSTEM
// ==========================================

function getToastContainer() {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  return container;
}

function showNotificationToast(title, msg, sandboxUrl) {
  const container = getToastContainer();
  
  const toast = document.createElement('div');
  toast.className = 'toast-notification';
  
  let linkHtml = '';
  if (sandboxUrl) {
    if (sandboxUrl.startsWith('http')) {
      linkHtml = `<a href="${sandboxUrl}" target="_blank" class="toast-link">✉ View sent email in sandbox</a>`;
    } else {
      linkHtml = `<a href="${sandboxUrl}" class="toast-link" style="color: var(--primary); text-decoration: underline; font-size: 0.8rem; display: block; margin-top: 6px;">Go to Admin Portal →</a>`;
    }
  }
  
  toast.innerHTML = `
    <div class="toast-title">
      <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" style="color: var(--primary); flex-shrink: 0;">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
      ${title}
    </div>
    <div class="toast-msg">${msg}</div>
    ${linkHtml}
  `;
  
  container.appendChild(toast);
  
  // Auto remove after 8 seconds
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s ease-out reverse';
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, 8000);
}

// Resolve backend API URL dynamically based on local/production host environments
const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
const BACKEND_API_URL = isLocalHost 
  ? 'http://localhost:3002/api/notify' 
  : (() => {
      let path = window.location.pathname;
      if (!path.endsWith('/')) {
        if (path.includes('.')) {
          path = path.substring(0, path.lastIndexOf('/'));
        }
      }
      const baseDir = path.endsWith('/') ? path.slice(0, -1) : path;
      return `${window.location.origin}${baseDir}/notify.php`;
    })();

// Resolve authentication endpoint dynamically
const AUTH_API_URL = isLocalHost
  ? null
  : (() => {
      let path = window.location.pathname;
      if (!path.endsWith('/')) {
        if (path.includes('.')) {
          path = path.substring(0, path.lastIndexOf('/'));
        }
      }
      const baseDir = path.endsWith('/') ? path.slice(0, -1) : path;
      return `${window.location.origin}${baseDir}/auth.php`;
    })();

async function sendEmailNotification(type, subject, text, to = null, files = null) {
  console.log(`✉ Dispatching backend email alert: ${subject}`);
  try {
    const payload = { type, subject, text };
    if (to) payload.to = to;
    if (files) payload.files = files;
    
    const response = await fetch(BACKEND_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    
    const data = await response.json();
    if (data.success) {
      console.log('✅ Email Alert Dispatched: ' + data.previewUrl);
    } else {
      console.warn('❌ Backend SMTP error: ', data.message);
    }
  } catch (err) {
    console.error('❌ Failed to communicate with backend notification server: ', err);
  }
}



// ==========================================
// USER LOGIN MANAGEMENT
// ==========================================
function checkStoredUser() {
  const storedUser = localStorage.getItem('nc_user');
  if (storedUser) {
    currentUser = JSON.parse(storedUser);
    updateNavbarLoginState();
    startDashboardPolling();
  }
}

function startDashboardPolling() {
  if (dashboardPollInterval) clearInterval(dashboardPollInterval);
  dashboardPollInterval = setInterval(async () => {
    if (!currentUser) {
      clearInterval(dashboardPollInterval);
      dashboardPollInterval = null;
      return;
    }
    try {
      const resNego = await fetch("listings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_negotiations" })
      });
      const dataNego = await resNego.json();
      
      const resNotes = await fetch("listings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_notes" })
      });
      const dataNotes = await resNotes.json();

      if (dataNego.success && dataNotes.success) {
        const oldNegoLength = negotiationLogs.length;
        const oldNotesLength = notesList.length;
        
        negotiationLogs = dataNego.negotiations || [];
        notesList = dataNotes.notes || [];
        
        if ((negotiationLogs.length !== oldNegoLength || notesList.length !== oldNotesLength) && document.getElementById("dashboard-view").classList.contains("active")) {
          renderDashboard();
        }
      }
    } catch (err) {
      console.error("Error polling dashboard updates:", err);
    }
  }, 6000);
}

let authMode = 'login'; // 'login' or 'register'

function openLoginModal(subMsg = '') {
  setAuthMode('login'); // Always default to login on open
  if (subMsg) {
    document.getElementById('login-modal-sub').innerText = subMsg;
  }
  openModal('login-modal');
}

function setAuthMode(mode) {
  authMode = mode;
  
  const tabLogin = document.getElementById('auth-tab-login');
  const tabRegister = document.getElementById('auth-tab-register');
  const nameGroup = document.getElementById('auth-group-name');
  const roleGroup = document.getElementById('auth-group-role');
  const submitBtn = document.getElementById('auth-submit-btn');
  const subText = document.getElementById('login-modal-sub');
  
  const nameInput = document.getElementById('login-name');
  
  if (mode === 'login') {
    tabLogin.style.color = 'var(--primary)';
    tabLogin.style.borderBottom = '2px solid var(--primary)';
    tabLogin.style.fontWeight = '700';
    
    tabRegister.style.color = 'var(--text-secondary)';
    tabRegister.style.borderBottom = 'none';
    tabRegister.style.fontWeight = '600';
    
    nameGroup.style.display = 'none';
    roleGroup.style.display = 'none';
    nameInput.required = false;
    
    subText.innerText = "Please sign in to unlock administrative dashboards and transaction controls.";
    submitBtn.innerText = "Sign In";
  } else {
    tabRegister.style.color = 'var(--primary)';
    tabRegister.style.borderBottom = '2px solid var(--primary)';
    tabRegister.style.fontWeight = '700';
    
    tabLogin.style.color = 'var(--text-secondary)';
    tabLogin.style.borderBottom = 'none';
    tabLogin.style.fontWeight = '600';
    
    nameGroup.style.display = 'block';
    roleGroup.style.display = 'block';
    nameInput.required = true;
    
    subText.innerText = "Create an account to track your note investments, submit listings, or log transaction histories.";
    submitBtn.innerText = "Create Account";
  }
}

function handleAuthSubmit(e) {
  e.preventDefault();
  if (authMode === 'login') {
    handleLoginSubmit().catch(err => console.error(err));
  } else {
    handleRegisterSubmit().catch(err => console.error(err));
  }
}

async function handleLoginSubmit() {
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-pass').value;
  
  if (AUTH_API_URL) {
    try {
      const response = await fetch(AUTH_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', email, password })
      });
      
      const data = await response.json();
      if (response.ok && data.success) {
        currentUser = data.user;
      } else {
        showNotificationToast('Authentication Failed', data.message || 'Login rejected.', null);
        return;
      }
    } catch (err) {
      console.error('Server auth error: ', err);
      showNotificationToast('Connection Error', 'Could not reach login server. Please try again.', null);
      return;
    }
  } else {
    // Local fallback
    const namePart = email.split('@')[0];
    currentUser = {
      email: email,
      name: namePart.charAt(0).toUpperCase() + namePart.slice(1),
      role: email === 'admin@notecentral.com' ? 'Admin' : 'User'
    };
  }
  
  localStorage.setItem('nc_user', JSON.stringify(currentUser));
  updateNavbarLoginState();
  startDashboardPolling();
  closeModal('login-modal');
  resetAuthForm();
  
  // Pre-populate wizard fields
  const wizNameField = document.getElementById("wiz-name");
  const wizEmailField = document.getElementById("wiz-email");
  if (wizNameField && wizEmailField) {
    wizNameField.value = currentUser.name;
    wizEmailField.value = currentUser.email;
  }
  
  showNotificationToast(
    'Login Successful',
    `Welcome back, ${currentUser.name}! Signed in.`,
    null
  );
  
  if (window.location.hash === '#wizard') {
    switchView('wizard');
  } else {
    switchView('dashboard');
  }
}

async function handleRegisterSubmit() {
  const name = document.getElementById('login-name').value;
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-pass').value;
  const role = document.getElementById('login-role').value;
  
  if (password.length < 6) {
    showNotificationToast(
      'Invalid Password',
      'Password must be at least 6 characters long.',
      null
    );
    return;
  }
  
  if (AUTH_API_URL) {
    try {
      const response = await fetch(AUTH_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', email, password, name, role })
      });
      
      const data = await response.json();
      if (response.ok && data.success) {
        currentUser = {
          email: email,
          name: name,
          role: role
        };
      } else {
        showNotificationToast('Registration Failed', data.message || 'Registration rejected.', null);
        return;
      }
    } catch (err) {
      console.error('Server registration error: ', err);
      showNotificationToast('Connection Error', 'Could not reach registration server. Please try again.', null);
      return;
    }
  } else {
    // Local fallback
    currentUser = {
      email: email,
      name: name,
      role: role
    };
  }
  
  localStorage.setItem('nc_user', JSON.stringify(currentUser));
  updateNavbarLoginState();
  closeModal('login-modal');
  resetAuthForm();
  
  // Pre-populate wizard fields
  const wizNameField = document.getElementById("wiz-name");
  const wizEmailField = document.getElementById("wiz-email");
  if (wizNameField && wizEmailField) {
    wizNameField.value = currentUser.name;
    wizEmailField.value = currentUser.email;
  }
  
  showNotificationToast(
    'Account Registered',
    `Welcome, ${currentUser.name}! Registered successfully as ${currentUser.role}.`,
    null
  );
  
  // Notify the admin and send a welcome email to the new registrant.
  const bodyText = `A new user has registered on the NoteCentral platform:
  
Full Name: ${name}
Email Address: ${email}
Account Type: ${role}
Registration Time: ${new Date().toLocaleString()}`;

  sendEmailNotification('register', `New User Registration - ${name} (${role})`, bodyText);

  const welcomeBody = `Hi ${name},

Welcome to NoteCentral! Your account has been created successfully.

Email: ${email}
Account Type: ${role}

You can now sign in and access your dashboard.

Thanks,
NoteCentral Team`;

  sendEmailNotification('register_welcome', 'Welcome to NoteCentral', welcomeBody, email);
  
  if (window.location.hash === '#wizard') {
    switchView('wizard');
  } else {
    switchView('dashboard');
  }
}

/*
async function handleOtpSubmit(e) {
  e.preventDefault();
  const otp = document.getElementById('verify-otp').value;
  
  if (!pendingVerifyEmail || !otp) return;
  
  try {
    const response = await fetch(AUTH_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify_otp', email: pendingVerifyEmail, otp: otp })
    });
    
    const data = await response.json();
    if (response.ok && data.success) {
      currentUser = data.user;
      localStorage.setItem('nc_user', JSON.stringify(currentUser));
      updateNavbarLoginState();
      startDashboardPolling();
      closeModal('login-modal');
      resetAuthForm();
      
      showNotificationToast(
        'Email Verified',
        `Welcome to NoteCentral, ${currentUser.name}! Account activated.`,
        null
      );
      
      if (window.location.hash === '#wizard') {
        switchView('wizard');
      } else {
        switchView('dashboard');
      }
    } else {
      showNotificationToast('Verification Failed', data.message || 'Incorrect OTP code.', null);
    }
  } catch (err) {
    console.error('OTP verification server error: ', err);
    showNotificationToast('Connection Error', 'Could not verify code. Please try again.', null);
  }
}

async function handleResendOtp() {
  if (!pendingVerifyEmail) return;
  
  try {
    const response = await fetch(AUTH_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend_otp', email: pendingVerifyEmail })
    });
    
    const data = await response.json();
    if (response.ok && data.success) {
      showNotificationToast('OTP Resent', 'A new verification code has been sent.', null);
    } else {
      showNotificationToast('Failed to Resend', data.message || 'Resend request rejected.', null);
    }
  } catch (err) {
    console.error('OTP resend server error: ', err);
    showNotificationToast('Connection Error', 'Could not contact verification server.', null);
  }
}
*/

function resetAuthForm() {
  const loginForm = document.getElementById('login-modal-form');
  const verifyForm = document.getElementById('login-verify-form');
  if (loginForm) loginForm.reset();
  if (verifyForm) verifyForm.reset();
  
  const authTabs = document.getElementById('auth-tabs-container');
  const subText = document.getElementById('login-modal-sub');
  const loginModalForm = document.getElementById('login-modal-form');
  const verifyGroup = document.getElementById('login-verify-group');
  if (authTabs) authTabs.style.display = 'flex';
  if (subText) subText.style.display = 'block';
  if (loginModalForm) loginModalForm.style.display = 'block';
  if (verifyGroup) verifyGroup.style.display = 'none';
  pendingVerifyEmail = "";
}

function handleLogout() {
  currentUser = null;
  localStorage.removeItem('nc_user');
  updateNavbarLoginState();
  if (dashboardPollInterval) {
    clearInterval(dashboardPollInterval);
    dashboardPollInterval = null;
  }
  
  showNotificationToast(
    'Logged Out',
    'You have signed out of NoteCentral.',
    null
  );
  
  // Redirect to home if on admin or dashboard view
  if (window.location.hash === '#admin' || window.location.hash === '#dashboard') {
    switchView('home');
  }
}

function updateNavbarLoginState() {
  const loginBtn = document.getElementById('nav-login-btn');
  const adminLink = document.getElementById('link-admin');
  const dashboardLink = document.getElementById('link-dashboard');
  const homeLink = document.getElementById('link-home');
  const calcLink = document.getElementById('link-calculator');
  const browseBtn = document.getElementById('nav-browse-btn');
  
  if (!loginBtn) return;
  
  if (currentUser) {
    loginBtn.innerText = `Sign Out (${currentUser.name})`;
    loginBtn.onclick = handleLogout;
    loginBtn.style.color = 'var(--color-danger)';
    
    // Hide marketing links to show app-specific navbar
    if (homeLink) homeLink.style.display = 'none';
    if (calcLink) calcLink.style.display = 'none';
    if (browseBtn) browseBtn.style.display = 'none';
    
    // Show Admin Console link ONLY if the email matches admin@notecentral.com
    if (currentUser.email === 'admin@notecentral.com' && adminLink) {
      adminLink.style.display = 'inline-block';
    } else if (adminLink) {
      adminLink.style.display = 'none';
    }
    
    // Show My Dashboard link only for standard users
    if (currentUser.email !== 'admin@notecentral.com' && dashboardLink) {
      dashboardLink.style.display = 'inline-block';
    } else if (dashboardLink) {
      dashboardLink.style.display = 'none';
    }
  } else {
    loginBtn.innerText = 'Sign In';
    loginBtn.onclick = () => openLoginModal();
    loginBtn.style.color = 'var(--text-secondary)';
    
    // Show marketing links for logged out state
    if (homeLink) homeLink.style.display = 'inline-block';
    if (calcLink) calcLink.style.display = 'inline-block';
    if (browseBtn) browseBtn.style.display = 'inline-block';
    
    if (adminLink) {
      adminLink.style.display = 'none';
    }
    if (dashboardLink) {
      dashboardLink.style.display = 'none';
    }
  }
}

// Router fallback & direct hash routing
window.addEventListener('hashchange', () => {
  const hash = window.location.hash.replace('#', '') || 'home';
  const validViews = ['home', 'marketplace', 'calculator', 'wizard', 'admin', 'dashboard', 'contact'];
  
  if (!validViews.includes(hash)) {
    switchView('home');
  } else {
    // If not already active, switch view to sync state
    const targetPanel = document.getElementById(`${hash}-view`);
    if (targetPanel && !targetPanel.classList.contains('active')) {
      switchView(hash);
    }
  }
});

// ==========================================
// USER PORTAL DASHBOARD RENDERING ENGINE
// ==========================================
function renderDashboard() {
  if (!currentUser) {
    switchView('home');
    return;
  }
  
  document.getElementById('portal-title').innerText = `${currentUser.name}'s Portal`;
  document.getElementById('portal-subtitle').innerText = `Manage your NoteCentral account dashboard`;
  
  const roleBadge = document.getElementById('portal-role-badge');
  if (roleBadge) {
    roleBadge.innerText = currentUser.role || 'User';
  }
  
  const metricsContainer = document.getElementById('portal-metrics');
  const tableContainer1 = document.getElementById('portal-table-container-1');
  const tableContainer2 = document.getElementById('portal-table-container-2');
  const tableTitle1 = document.getElementById('portal-table-title-1');
  const tableTitle2 = document.getElementById('portal-table-title-2');
  const actionsContainer = document.getElementById('portal-actions-container');
  const widgetTitle = document.getElementById('portal-widget-title');
  const widgetContainer = document.getElementById('portal-widget-container');

  const role = currentUser.role || 'Buyer';

  if (role === 'Buyer') {
    renderBuyerDashboard(metricsContainer, tableContainer1, tableTitle1, tableContainer2, tableTitle2, actionsContainer, widgetTitle, widgetContainer);
  } else if (role === 'Seller') {
    renderSellerDashboard(metricsContainer, tableContainer1, tableTitle1, tableContainer2, tableTitle2, actionsContainer, widgetTitle, widgetContainer);
  } else if (role === 'Broker') {
    renderBrokerDashboard(metricsContainer, tableContainer1, tableTitle1, tableContainer2, tableTitle2, actionsContainer, widgetTitle, widgetContainer);
  } else if (role === 'Admin') {
    renderAdminDashboardPlaceholder(metricsContainer, tableContainer1, tableTitle1, tableContainer2, tableTitle2, actionsContainer, widgetTitle, widgetContainer);
  }
}

function renderAdminDashboardPlaceholder(metrics, t1, title1, t2, title2, actions, wTitle, wContainer) {
  // Ensure elements are visible
  t2.style.display = "block";
  
  metrics.innerHTML = `
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">System Moderation</span>
      <div class="portal-metric-value">Console Active</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Total Active Notes</span>
      <div class="portal-metric-value">${notesList.length} Notes</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Bids / Negotiations</span>
      <div class="portal-metric-value">${negotiationLogs.length} Rooms</div>
    </div>
  `;

  title1.innerText = "System Authorization Status";
  t1.innerHTML = `
    <div style="text-align: center; color: var(--text-secondary); padding: 32px 24px; font-size: 0.88rem;">
      <p style="margin-bottom: 16px; font-weight: 600; color: var(--color-performing); font-size: 1.05rem;">✔ Administrator Console Access Granted</p>
      <p style="margin-bottom: 24px;">NoteCentral systems are operating normally. To manage note listings, verify collateral documentation, and moderate chat communications, launch the moderation workspace.</p>
      <a href="admin.html" class="btn btn-primary" style="display: inline-flex; align-items: center; justify-content: center; text-decoration: none; padding: 8px 24px; font-weight: 600; font-family: var(--font-header);">Open Admin Console</a>
    </div>
  `;

  title2.innerText = "Admin Security Policy";
  t2.innerHTML = `
    <table class="portal-table">
      <thead>
        <tr>
          <th>Session Type</th>
          <th>Host Security</th>
          <th>2FA Status</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="font-weight:600; color: var(--color-danger);">System Root Owner</td>
          <td>SSL Encrypted</td>
          <td><span class="portal-status-badge active">Google TOTP Enabled</span></td>
        </tr>
      </tbody>
    </table>
  `;

  actions.innerHTML = `
    <a href="admin.html" class="btn btn-primary" style="width: 100%; text-align: center; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; font-weight: 600; font-family: var(--font-header);">Launch Admin Panel</a>
    <button class="btn btn-secondary" onclick="handleLogout()" style="width: 100%;">Sign Out Session</button>
  `;

  wTitle.innerText = "Security Warning";
  wContainer.innerHTML = `
    <div style="font-size: 0.85rem; line-height: 1.5; color: var(--text-secondary);">
      <p style="margin-bottom: 12px; color: var(--color-danger); font-weight: 700;">⚠ Restricted Console</p>
      <p>Your session is flagged as root administrator. Do not share session credentials or leave this workstation unattended.</p>
    </div>
  `;
}

function renderBuyerDashboard(metrics, t1, title1, t2, title2, actions, wTitle, wContainer) {
  const buyerBids = negotiationLogs.filter(log => log.buyerEmail === currentUser.email);
  const activeOffersCount = buyerBids.length;
  
  metrics.innerHTML = `
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Active Offers Made</span>
      <div class="portal-metric-value">${activeOffersCount} Bids</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Saved Listings</span>
      <div class="portal-metric-value">0 Assets</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Avg Yield Target</span>
      <div class="portal-metric-value">-</div>
    </div>
  `;

  title1.innerText = "Your Purchase Offers & Negotiations";
  if (buyerBids.length === 0) {
    t1.innerHTML = `
      <div style="text-align: center; color: var(--text-secondary); padding: 24px; font-size: 0.88rem;">
        You have not submitted any bids yet. <a href="javascript:void(0)" onclick="switchView('marketplace')" style="color: var(--primary); font-weight: 600; text-decoration: none;">Browse listings</a> to start investing.
      </div>
    `;
  } else {
    let rowsHtml = '';
    buyerBids.forEach(bid => {
      rowsHtml += `
        <tr>
          <td style="font-weight:600;">${bid.note.address.split(',')[0]}</td>
          <td>$${bid.note.price.toLocaleString()}</td>
          <td style="color: var(--primary); font-weight:600;">$${bid.currentBid.toLocaleString()}</td>
          <td><span class="portal-status-badge negotiating">Negotiating</span></td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="openBiddingModal(${bid.note.id})" style="padding: 4px 10px; font-size: 0.78rem;">Open Chat Room</button>
          </td>
        </tr>
      `;
    });
    t1.innerHTML = `
      <table class="portal-table">
        <thead>
          <tr>
            <th>Asset Location</th>
            <th>Asking Price</th>
            <th>Your Offer</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    `;
  }

  title2.innerText = "Saved Asset Watchlist";
  t2.innerHTML = `
    <div style="text-align: center; color: var(--text-secondary); padding: 24px; font-size: 0.88rem;">
      Your watchlist is currently empty. Browse listings to save notes here.
    </div>
  `;

  actions.innerHTML = `
    <button class="btn btn-primary" onclick="switchView('marketplace')" style="width: 100%;">Browse Marketplace</button>
    <button class="btn btn-secondary" onclick="switchView('calculator')" style="width: 100%;">Open Note Calculator</button>
  `;

  wTitle.innerText = "Investment Guide";
  wContainer.innerHTML = `
    <div style="font-size: 0.85rem; line-height: 1.5; color: var(--text-secondary);">
      <p style="margin-bottom: 12px;">Welcome to your Buyer Portal. When you find a note, click <strong>"Negotiate Note Opportunity"</strong> to send an offer instantly to the seller.</p>
      <a href="javascript:void(0)" class="toast-link" onclick="showNotificationToast('Resource Download', 'Downloading Buyer Guide Checklist...', null)" style="font-weight: 600; display: inline-flex; align-items: center; gap: 4px; text-decoration: none;">
        ✉ Download Diligence Blueprint (PDF)
      </a>
    </div>
  `;
}

// ==========================================
// OFFER ACCEPT / REJECT HANDLER
// ==========================================
async function handleOfferResponse(offerId, action) {
  const log = negotiationLogs.find(l => l.id == offerId || l.transactionId == offerId);
  if (!log) return;

  if (action === 'accept') {
    log.status = 'accepted';
    log.history.push({ sender: 'System', text: 'Your offer has been accepted by the Seller! The chat room is now open. You may continue negotiations directly.' });
    await saveNegotiationsToServer();
    const buyerEmail = log.buyerEmail;
    const buyerName  = log.buyerName || 'Buyer';
    if (buyerEmail) {
      const body = `Hello ${buyerName},\n\nGreat news! The Seller has ACCEPTED your offer of $${log.currentBid.toLocaleString()} on ${log.note.address.split(',')[0]}.\n\nLog into NoteCentral to continue the negotiation in the chat room.`;
      sendEmailNotification('offer_accepted', `NoteCentral: Your Offer Was Accepted!`, body, buyerEmail);
    }
    showNotificationToast('Offer Accepted', 'The buyer has been notified. Chat room is now open.', null);

  } else if (action === 'reject') {
    log.status = 'rejected';
    log.history.push({ sender: 'System', text: 'We\'re sorry, the Seller has declined your offer. You may submit a new offer or browse other listings.' });
    await saveNegotiationsToServer();
    const buyerEmail = log.buyerEmail;
    const buyerName  = log.buyerName || 'Buyer';
    if (buyerEmail) {
      const body = `Hello ${buyerName},\n\nThe Seller has DECLINED your offer of $${log.currentBid.toLocaleString()} on ${log.note.address.split(',')[0]}.\n\nYou may log into NoteCentral to submit a revised offer or browse other available listings.`;
      sendEmailNotification('offer_rejected', `NoteCentral: Offer Update on ${log.note.address.split(',')[0]}`, body, buyerEmail);
    }
    showNotificationToast('Offer Rejected', 'The buyer has been notified of the rejection.', null);
  }

  renderDashboard();
}

function renderSellerDashboard(metrics, t1, title1, t2, title2, actions, wTitle, wContainer) {
  const isNCAdmin = (currentUser && (currentUser.role === 'Admin' || currentUser.email === 'achutha@ipro-global.com' || currentUser.email === 'admin@notecentral.com'));
  const sellerLiveNotes = notesList.filter(n => isNCAdmin || n.submitterEmail === currentUser.email);
  const sellerPendingNotes = pendingNotesList.filter(n => isNCAdmin || n.submitterEmail === currentUser.email);
  
  let totalUpb = 0;
  sellerLiveNotes.forEach(n => totalUpb += n.upb);
  sellerPendingNotes.forEach(n => totalUpb += n.upb);

  metrics.innerHTML = `
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Listed Assets (Live)</span>
      <div class="portal-metric-value">${sellerLiveNotes.length} Listings</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Pending Verification</span>
      <div class="portal-metric-value">${sellerPendingNotes.length} Listings</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Total Portfolio UPB</span>
      <div class="portal-metric-value">$${totalUpb.toLocaleString()}</div>
    </div>
  `;

  title1.innerText = "Your Note Listings & Offer Pipeline";
  const allMyNotes = [...sellerLiveNotes, ...sellerPendingNotes];
  
  if (allMyNotes.length === 0) {
    t1.innerHTML = `
      <div style="text-align: center; color: var(--text-secondary); padding: 24px; font-size: 0.88rem;">
        You have not listed any mortgage note opportunities yet. <a href="javascript:void(0)" onclick="switchView('wizard')" style="color: var(--primary); font-weight: 600; text-decoration: none;">Sell a note</a> to get started.
      </div>
    `;
  } else {
    let rowsHtml = '';
    allMyNotes.forEach(note => {
      const isPending = pendingNotesList.some(n => n.id === note.id);
      rowsHtml += `
        <tr>
          <td style="font-weight:600;">${note.address.split(',')[0]}</td>
          <td>$${note.upb.toLocaleString()}</td>
          <td>$${note.price.toLocaleString()}</td>
          <td>
            <span class="portal-status-badge ${isPending ? 'pending' : 'active'}">
              ${isPending ? 'Pending Approval' : 'Live Active'}
            </span>
          </td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="openDetailModal(${note.id})" style="padding: 4px 10px; font-size: 0.78rem;">Preview Sheet</button>
          </td>
        </tr>
      `;
    });
    t1.innerHTML = `
      <table class="portal-table">
        <thead>
          <tr>
            <th>Asset Location</th>
            <th>UPB</th>
            <th>Asking Price</th>
            <th>Moderation Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    `;
  }

  title2.innerText = "Offers Received on Your Notes";
  const myOffers = negotiationLogs.filter(log => isNCAdmin || log.note.submitterEmail === currentUser.email);

  if (myOffers.length === 0) {
    t2.innerHTML = `
      <div style="text-align: center; color: var(--text-secondary); padding: 24px; font-size: 0.88rem;">
        No active offers received yet. NoteCentral brokers are marketing your approved deals.
      </div>
    `;
  } else {
    let rowsHtml = '';
    myOffers.forEach(offer => {
      const chatButton = `<button class="btn btn-secondary btn-sm" onclick="openBiddingModal(null, '${offer.id}')" style="padding: 4px 10px; font-size: 0.78rem;">Open Chat</button>`;
      
      let actionHtml = '';
      if (offer.status === 'accepted') {
        actionHtml = `<span class="portal-status-badge active" style="font-size:0.78rem;">✓ Accepted</span>`;
      } else if (offer.status === 'rejected') {
        actionHtml = `<span class="portal-status-badge pending" style="font-size:0.78rem;">✗ Rejected</span>`;
      } else {
        actionHtml = `
          <button class="btn btn-primary btn-sm" onclick="handleOfferResponse('${offer.id}', 'accept')" style="padding: 4px 10px; font-size: 0.78rem; margin-right:4px;">Accept</button>
          <button class="btn btn-sm" onclick="handleOfferResponse('${offer.id}', 'reject')" style="padding: 4px 10px; font-size: 0.78rem; background:#ef4444; color:#fff; border:none; border-radius:var(--radius-sm); cursor:pointer;">Reject</button>
        `;
      }
      
      rowsHtml += `
        <tr>
          <td style="font-weight:600;">${offer.note.address.split(',')[0]}</td>
          <td>Anonymous</td>
          <td style="color: var(--color-performing); font-weight:600;">$${offer.currentBid.toLocaleString()}</td>
          <td>${chatButton}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    });
    t2.innerHTML = `
      <table class="portal-table">
        <thead>
          <tr>
            <th>Asset</th>
            <th>Offer From</th>
            <th>Offer Price</th>
            <th>Chat Room</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    `;
  }

  actions.innerHTML = `
    <button class="btn btn-primary" onclick="switchView('wizard')" style="width: 100%;">Sell a New Note</button>
    <button class="btn btn-secondary" onclick="showNotificationToast('Resource Download', 'Downloading Seller Kit Package...', null)" style="width: 100%;">Seller Resource Kit</button>
  `;

  wTitle.innerText = "Seller Center Guidelines";
  wContainer.innerHTML = `
    <div style="font-size: 0.85rem; line-height: 1.5; color: var(--text-secondary);">
      <p style="margin-bottom: 12px;">Submit notes using the wizard. Approved opportunities go live nationwide. NoteCentral handles escrow routing, escrow closing documents, and payment tracking.</p>
    </div>
  `;
}

function renderBrokerDashboard(metrics, t1, title1, t2, title2, actions, wTitle, wContainer) {
  metrics.innerHTML = `
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Managed Opportunities</span>
      <div class="portal-metric-value">3 Notes</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Deals Brokered</span>
      <div class="portal-metric-value">2 Escrows</div>
    </div>
    <div class="portal-metric-card">
      <span class="metric-label" style="font-size:0.75rem; text-transform:uppercase; color:var(--text-secondary); font-weight:700;">Estimated Commissions</span>
      <div class="portal-metric-value">$8,750</div>
    </div>
  `;

  title1.innerText = "Co-Brokered Deal Pipelines";
  t1.innerHTML = `
    <table class="portal-table">
      <thead>
        <tr>
          <th>Asset</th>
          <th>UPB</th>
          <th>Yield Target</th>
          <th>Diligence Stage</th>
          <th>Pipeline Status</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="font-weight:600;">1482 Oakwood Dr (TX)</td>
          <td>$145,000</td>
          <td>9.2%</td>
          <td>Note & Title Verified</td>
          <td><span class="portal-status-badge negotiating">Under Contract</span></td>
        </tr>
        <tr>
          <td style="font-weight:600;">4920 Citrus Lane (FL)</td>
          <td>$98,000</td>
          <td>11.4%</td>
          <td>Collateral Pending</td>
          <td><span class="portal-status-badge pending">Awaiting Files</span></td>
        </tr>
        <tr>
          <td style="font-weight:600;">884 Piedmont Ave (GA)</td>
          <td>$280,000</td>
          <td>8.7%</td>
          <td>Completed Escrow</td>
          <td><span class="portal-status-badge active" style="background-color: var(--primary-gradient); color: white;">Closed Deal</span></td>
        </tr>
      </tbody>
    </table>
  `;

  title2.innerText = "Escrow Closings & Commissions";
  t2.innerHTML = `
    <table class="portal-table">
      <thead>
        <tr>
          <th>Asset ID</th>
          <th>Closing Escrow</th>
          <th>Comm. Fee</th>
          <th>Settlement Status</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="font-weight:600;">Asset #1001</td>
          <td>Standard Escrow Agent</td>
          <td style="font-weight:600; color: var(--color-performing);">$3,750</td>
          <td><span class="portal-status-badge active">Settled</span></td>
        </tr>
        <tr>
          <td style="font-weight:600;">Asset #1003</td>
          <td>National Trust Corp</td>
          <td style="font-weight:600; color: var(--color-performing);">$5,000</td>
          <td><span class="portal-status-badge pending">In Escrow</span></td>
        </tr>
      </tbody>
    </table>
  `;

  actions.innerHTML = `
    <button class="btn btn-primary" onclick="switchView('marketplace')" style="width: 100%;">Browse Catalog</button>
    <button class="btn btn-secondary" onclick="showNotificationToast('Escrow Workspace', 'Escrow deal rooms loaded.', null)" style="width: 100%;">Board Escrow Workspace</button>
  `;

  wTitle.innerText = "Broker Standards";
  wContainer.innerHTML = `
    <div style="font-size: 0.85rem; line-height: 1.5; color: var(--text-secondary);">
      <p style="margin-bottom: 12px;">Ensure all title documents, escrow milestones, and loan histories are reviewed before closing. Commissions are wired instantly upon title recording.</p>
    </div>
  `;
}
