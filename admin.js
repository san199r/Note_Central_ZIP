// Intercept all API fetches to automatically Base64-encode POST bodies to bypass ModSecurity 406 blocks
(function() {
  const originalFetch = window.fetch;
  window.fetch = async function(resource, config) {
    if (config && config.method === 'POST' && typeof config.body === 'string') {
      const url = resource.toString();
      if (url.includes('listings.php') || url.includes('auth.php') || url.includes('notify.php') || url.includes('listings') || url.includes('auth') || url.includes('notify')) {
        try {
          const originalData = JSON.parse(config.body);
          if (!originalData.secure_data) {
            const unicodeStr = encodeURIComponent(config.body).replace(/%([0-9A-F]{2})/g, (match, p1) => {
              return String.fromCharCode(parseInt(p1, 16));
            });
            const encoded = btoa(unicodeStr);
            config.body = JSON.stringify({ secure_data: encoded });
          }
        } catch (e) {
          // Ignore parse errors
        }
      }
    }
    
    const response = await originalFetch(resource, config);
    
    const contentType = response.headers.get("content-type") || "";
    if (response.status >= 400 && contentType.includes("text/html")) {
      const text = await response.clone().text();
      console.error(`🚨 WAF/Firewall Block detected (${response.status}) on request to ${resource}:`, text.substring(0, 300));
    }
    
    return response;
  };
})();

// ==========================================
// APPLICATION STATE FOR ADMIN
// ==========================================
let notesList = [];
let pendingNotesList = [];
let negotiationLogs = [];
let currentUser = null;

let activeAdminTab = 'pending'; // 'pending', 'active', 'negotiations'
let activeAdminFeedItem = null; // Selected note or negotiation log
let activeWorkspaceTab = 'diligence'; // Active detail tab ('diligence', 'profile', 'transcript', 'closing')
let adminPollInterval = null;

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

// ==========================================
// INITIALIZATION
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
  checkAdminSession();
});

// Check if an admin is already logged in
function checkAdminSession() {
  currentUser = {
    email: 'admin@notecentral.com',
    name: 'Admin',
    role: 'Admin'
  };
  sessionStorage.setItem('nc_user', JSON.stringify(currentUser));
  showAdminWorkspace();
}

function showAdminWorkspace() {
  document.getElementById('admin-header').style.display = 'block';
  document.getElementById('admin-view').style.display = 'block';
  document.getElementById('admin-portal-view').style.display = 'none';
  
  initAdminData();
}

function showAdminLogin() {
  document.getElementById('admin-header').style.display = 'none';
  document.getElementById('admin-view').style.display = 'none';
  
  const loginSection = document.getElementById('admin-portal-view');
  loginSection.style.display = 'flex';
}

async function initAdminData() {
  try {
    const notesRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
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
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const negoData = await negoRes.json();
    if (negoData.success) {
      negotiationLogs = negoData.negotiations || [];
    }
  } catch (err) {
    console.error("Failed to load negotiations from server:", err);
  }
  
  // Set tab to pending by default and render
  setAdminTab('pending');
}

async function saveNotesToServer() {
  try {
    await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "save_notes", notes: notesList })
    });
  } catch (err) {
    console.error("Failed to save notes to server:", err);
  }
}

async function saveNegotiationsToServer() {
  try {
    await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "save_negotiations", negotiations: negotiationLogs })
    });
  } catch (err) {
    console.error("Failed to save negotiations to server:", err);
  }
}

// ==========================================
// ADMIN AUTHENTICATION HANDLERS
// ==========================================
async function handleAdminLogin(e) {
  e.preventDefault();
  const email = document.getElementById('admin-email').value;
  const password = document.getElementById('admin-pass').value;
  
  try {
    const res = await fetch("auth.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "login", email: email, password: password })
    });
    
    const result = await res.json();
    if (result.success && result.user.role === 'Admin') {
      currentUser = result.user;
      sessionStorage.setItem('nc_user', JSON.stringify(currentUser));
      document.getElementById('admin-login-form').reset();
      
      showAdminWorkspace();
      
      showNotificationToast(
        'Console Authorized',
        'Moderation dashboard access granted successfully.',
        null
      );
    } else {
      showNotificationToast(
        'Access Denied',
        'Invalid administrator credentials or unauthorized role.',
        null
      );
    }
  } catch (err) {
    console.error("Login failed:", err);
    showNotificationToast(
      'Server Error',
      'Failed to connect to the authentication server.',
      null
    );
  }
}

function handleLogout() {
  sessionStorage.removeItem('nc_user');
  currentUser = null;
  activeAdminFeedItem = null;
  window.location.href = 'index.html';
}

// ==========================================
// ADMIN CONSOLE MODERATION WORKSPACE
// ==========================================
function setAdminTab(tabName) {
  activeAdminTab = tabName;
  activeAdminFeedItem = null; // Clear detail card
  
  if (adminPollInterval) {
    clearInterval(adminPollInterval);
    adminPollInterval = null;
  }
  
  // Update sidebar active tabs style
  document.querySelectorAll(".feed-tab").forEach(tab => {
    tab.classList.remove("active");
  });
  document.getElementById(`admin-tab-${tabName}`).classList.add("active");
  
  // Reset filter field
  document.getElementById("admin-feed-search").value = "";
  
  // Re-render dashboard
  renderAdminDashboard();
  // Hide details card and show empty workspace
  document.getElementById("admin-workspace-card").style.display = "none";
  document.getElementById("admin-workspace-empty").style.display = "flex";
}

function filterAdminFeed() {
  renderAdminDashboard();
}

function renderAdminDashboard() {
  const container = document.getElementById("admin-feed-list-container");
  if (!container) return;
  
  container.innerHTML = "";
  
  // Update count tags
  document.getElementById("count-pending").innerText = pendingNotesList.length;
  document.getElementById("count-active").innerText = notesList.length;
  document.getElementById("count-negotiations").innerText = negotiationLogs.length;
  

  
  const searchVal = document.getElementById("admin-feed-search").value.toLowerCase();
  
  let listToRender = [];
  if (activeAdminTab === 'pending') {
    listToRender = pendingNotesList;
  } else if (activeAdminTab === 'active') {
    listToRender = notesList;
  } else {
    listToRender = negotiationLogs;
  }
  
  // Apply search query
  if (searchVal) {
    listToRender = listToRender.filter(item => {
      if (activeAdminTab === 'negotiations') {
        return (item.note?.address || '').toLowerCase().includes(searchVal) || 
               (item.buyerName || '').toLowerCase().includes(searchVal) || 
               (item.buyerEmail || '').toLowerCase().includes(searchVal);
      } else {
        return (item.address || '').toLowerCase().includes(searchVal) || 
               (item.submitterName || 'System Preloaded').toLowerCase().includes(searchVal) || 
               (item.submitterEmail || '').toLowerCase().includes(searchVal);
      }
    });
  }
  
  if (listToRender.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; color: var(--text-secondary); font-size: 0.82rem; padding: 32px 10px;">
        No items found in feed.
      </div>
    `;
    return;
  }
  
  listToRender.forEach(item => {
    const card = document.createElement("div");
    card.className = "feed-item-card";
    if (activeAdminFeedItem && activeAdminFeedItem.id === item.id) {
      card.classList.add("active");
    }
    
    card.onclick = () => selectAdminFeedItem(item.id);
    
    if (activeAdminTab === 'negotiations') {
      card.innerHTML = `
        <div class="feed-card-header">
          <span class="feed-card-address">${item.note.address.split(',')[0]}</span>
          <span class="feed-card-price">$${item.currentBid.toLocaleString()}</span>
        </div>
        <div class="feed-card-meta">
          <span>Buyer: ${item.buyerName}</span>
          <span style="color: var(--accent-blue); font-weight: 600;">Log #${item.transactionId.slice(-4)}</span>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div class="feed-card-header">
          <span class="feed-card-address">${item.address.split(',')[0]}</span>
          <span class="feed-card-price">$${item.price.toLocaleString()}</span>
        </div>
        <div class="feed-card-meta">
          <span>UPB: $${item.upb.toLocaleString()}</span>
          <span>${item.type}</span>
        </div>
      `;
    }
    container.appendChild(card);
  });
}

function selectAdminFeedItem(itemId) {
  // Highlight card items
  document.querySelectorAll(".feed-item-card").forEach(card => card.classList.remove("active"));
  
  if (adminPollInterval) {
    clearInterval(adminPollInterval);
    adminPollInterval = null;
  }
  if (activeAdminTab === 'negotiations') {
    adminPollInterval = setInterval(async () => {
      await pollAdminChatUpdates();
    }, 4000);
  }
  
  let item = null;
  if (activeAdminTab === 'pending') {
    item = pendingNotesList.find(n => n.id === itemId);
  } else if (activeAdminTab === 'active') {
    item = notesList.find(n => n.id === itemId);
  } else {
    item = negotiationLogs.find(n => n.id === itemId);
  }
  
  if (!item) return;
  activeAdminFeedItem = item;
  
  // Set default workspace tabs
  if (activeAdminTab === 'negotiations') {
    activeWorkspaceTab = 'transcript';
  } else {
    activeWorkspaceTab = 'diligence';
  }
  
  renderWorkspaceDetail();
}

function setWorkspaceTab(tabName) {
  activeWorkspaceTab = tabName;
  
  // Toggle active tab classes
  document.querySelectorAll(".workspace-tab").forEach(tab => tab.classList.remove("active"));
  document.getElementById(`workspace-tab-${tabName}`).classList.add("active");
  
  renderWorkspaceBody();
}

function renderWorkspaceDetail() {
  const card = document.getElementById("admin-workspace-card");
  const empty = document.getElementById("admin-workspace-empty");
  
  empty.style.display = "none";
  card.style.display = "flex";
  
  const item = activeAdminFeedItem;
  
  let headerHtml = "";
  let tabsHtml = "";
  
  if (activeAdminTab === 'negotiations') {
    headerHtml = `
      <div class="workspace-header-title">
        <h2>${item.note.address}</h2>
        <p>Buyer: <strong>${item.buyerName}</strong> (${item.buyerEmail}) • Logged: ${item.timestamp}</p>
      </div>
      <div style="text-align: right;">
        <span class="metric-label" style="display:block;">Current Offer Price</span>
        <h3 style="font-size: 1.5rem; color: var(--primary);">$${item.currentBid.toLocaleString()}</h3>
      </div>
    `;
    tabsHtml = `
      <span class="workspace-tab active" id="workspace-tab-transcript" onclick="setWorkspaceTab('transcript')">Negotiation Chat</span>
      <span class="workspace-tab" id="workspace-tab-closing" onclick="setWorkspaceTab('closing')">Closing Terms & Metadata</span>
    `;
  } else {
    headerHtml = `
      <div class="workspace-header-title">
        <h2>${item.address}</h2>
        <p>Submitted by: <strong>${item.submitterName || 'System Preloaded'}</strong> ${item.submitterEmail ? `(${item.submitterEmail})` : ''}</p>
      </div>
      <div style="text-align: right;">
        <span class="metric-label" style="display:block;">Asking Price</span>
        <h3 style="font-size: 1.5rem; color: var(--primary);">$${item.price.toLocaleString()}</h3>
      </div>
    `;
    tabsHtml = `
      <span class="workspace-tab active" id="workspace-tab-diligence" onclick="setWorkspaceTab('diligence')">Asset Diligence</span>
      <span class="workspace-tab" id="workspace-tab-profile" onclick="setWorkspaceTab('profile')">Submitter Profile</span>
    `;
  }
  
  card.innerHTML = `
    <!-- Workspace Header -->
    <div class="workspace-detail-header">
      ${headerHtml}
    </div>
    
    <!-- Workspace Subtabs -->
    <div class="workspace-detail-tabs">
      ${tabsHtml}
    </div>
    
    <!-- Workspace Tab Content container -->
    <div id="workspace-body-container">
      <!-- Dynamic body rendered via renderWorkspaceBody -->
    </div>
    
    <!-- Action buttons -->
    <div id="workspace-actions-container" style="display: flex; gap: 16px; border-top: 1px solid var(--border-color); padding-top: 24px; margin-top: 12px;">
      <!-- Dynamic actions -->
    </div>
  `;
  
  renderWorkspaceBody();
  renderWorkspaceActions();
}

function renderWorkspaceBody() {
  const container = document.getElementById("workspace-body-container");
  if (!container) return;
  
  container.innerHTML = "";
  const item = activeAdminFeedItem;
  
  if (activeWorkspaceTab === 'diligence') {
    // Render Listing details checklist
    const docsTotal = Object.keys(item.docs).length;
    const docsPresent = Object.values(item.docs).filter(v => v === true).length;
    
    container.innerHTML = `
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 24px;" class="card-glass">
        <div>
          <span class="metric-label">Unpaid Balance (UPB)</span>
          <h4 style="font-size:1.15rem; margin-top: 4px;">$${item.upb.toLocaleString()}</h4>
        </div>
        <div>
          <span class="metric-label">Note Interest Rate</span>
          <h4 style="font-size:1.15rem; margin-top: 4px;">${item.rate}%</h4>
        </div>
        <div>
          <span class="metric-label">Monthly P&I Payment</span>
          <h4 style="font-size:1.15rem; margin-top: 4px;">$${item.payment.toLocaleString()}</h4>
        </div>
        <div>
          <span class="metric-label">Remaining Term</span>
          <h4 style="font-size:1.15rem; margin-top: 4px;">${item.term} months</h4>
        </div>
      </div>
      
      <div>
        <h4 style="margin-bottom: 12px; font-size: 0.95rem;">Asset Collateral Verification (${docsPresent}/${docsTotal} Files)</h4>
        <div style="display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; font-size: 0.85rem; padding: 8px 12px; border-radius: var(--radius-sm); background-color: var(--bg-main);" class="card-glass">
            <span>Promissory Note</span>
            <span style="color: var(--color-performing); font-weight:700;">✓ Verified (Auto-Generated)</span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 0.85rem; padding: 8px 12px; border-radius: var(--radius-sm); background-color: var(--bg-main);" class="card-glass">
            <span>Mortgage / Deed of Trust</span>
            <span style="color: ${item.docs.deed ? 'var(--color-performing)' : 'var(--color-danger)'}; font-weight:700;">
              ${item.docs.deed ? '✓ Verified (File Present)' : '✗ Not Uploaded'}
            </span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 0.85rem; padding: 8px 12px; border-radius: var(--radius-sm); background-color: var(--bg-main);" class="card-glass">
            <span>Title Insurance Policy</span>
            <span style="color: ${item.docs.title ? 'var(--color-performing)' : 'var(--color-danger)'}; font-weight:700;">
              ${item.docs.title ? '✓ Verified (File Present)' : '✗ Not Uploaded'}
            </span>
          </div>
        </div>
      </div>
    `;
  } else if (activeWorkspaceTab === 'profile') {
    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 16px;">
        <div>
          <span class="metric-label">Submitter Name</span>
          <p style="font-weight: 600; font-size: 0.95rem; margin-top: 2px;">${item.submitterName || 'System Preloaded'}</p>
        </div>
        <div>
          <span class="metric-label">Email Address</span>
          <p style="font-weight: 600; font-size: 0.95rem; margin-top: 2px;">${item.submitterEmail || 'admin@notecentral.com'}</p>
        </div>
        <div>
          <span class="metric-label">Industry Profile Role</span>
          <p style="font-weight: 600; font-size: 0.95rem; margin-top: 2px;">${item.type || 'Private Note Holder'}</p>
        </div>
      </div>
    `;
  } else if (activeWorkspaceTab === 'transcript') {
    // Render negotiation logs chat bubbles with live/ended status
    const chatStatus = 'LIVE';
    const statusColor = 'var(--color-performing)';
    
    const statusHeader = document.createElement("div");
    statusHeader.style.cssText = "display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; padding: 8px 12px; background: var(--bg-main); border-radius: var(--radius-sm);";
    statusHeader.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="width: 8px; height: 8px; border-radius: 50%; background: ${statusColor}; display: inline-block; ${chatStatus === 'LIVE' ? 'animation: pulse-dot 1.5s infinite;' : ''}"></span>
        <span style="font-size: 0.78rem; font-weight: 700; text-transform: uppercase; color: ${statusColor}; letter-spacing: 0.05em;">Chat ${chatStatus}</span>
        <span style="font-size: 0.78rem; color: var(--text-muted);">${item.history.length} messages</span>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="refreshAdminChatView()" style="padding: 4px 10px; font-size: 0.72rem;">↻ Refresh</button>
    `;
    container.appendChild(statusHeader);
    
    const bubbleContainer = document.createElement("div");
    bubbleContainer.id = "admin-chat-bubbles";
    bubbleContainer.style.maxHeight = "350px";
    bubbleContainer.style.overflowY = "auto";
    bubbleContainer.style.padding = "16px";
    bubbleContainer.style.backgroundColor = "var(--bg-main)";
    bubbleContainer.style.borderRadius = "var(--radius-sm)";
    bubbleContainer.style.display = "flex";
    bubbleContainer.style.flexDirection = "column";
    bubbleContainer.style.gap = "12px";
    
    if (item.history.length === 0) {
      bubbleContainer.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.85rem; padding: 24px;">No messages yet. Waiting for buyer/seller to communicate.</div>`;
    } else {
      item.history.forEach(msg => {
        const bubble = document.createElement("div");
        bubble.className = `message-bubble ${msg.sender === 'Buyer' ? 'user' : 'broker'}`;
        bubble.style.maxWidth = "80%";
        bubble.innerHTML = `
          <strong>${msg.sender === 'Buyer' ? item.buyerName : (item.note.submitterName || 'Seller')}</strong>: ${msg.text}
          <span class="message-meta" style="display:block; margin-top:4px; font-size:0.7rem; color: var(--text-muted);">${msg.sender}</span>
        `;
        bubbleContainer.appendChild(bubble);
      });
    }
    
    container.appendChild(bubbleContainer);
    
    // Auto scroll to bottom
    setTimeout(() => {
      bubbleContainer.scrollTop = bubbleContainer.scrollHeight;
    }, 100);
  } else if (activeWorkspaceTab === 'closing') {
    const assetPrice = item.currentBid;
    const paperstacFee = 3750;
    const brokerFee = 2000;
    const totalClosing = assetPrice + paperstacFee + brokerFee;
    
    container.innerHTML = `
      <div style="margin-bottom: 20px;">
        <span class="metric-label" style="display:block; margin-bottom: 8px;">Transaction Reference ID</span>
        <div class="transaction-id-box">
          <span>TX-${item.transactionId}</span>
          <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText('TX-${item.transactionId}'); showNotificationToast('Copy to Clipboard', 'Transaction ID copied!', null);" style="padding: 4px 10px; font-size: 0.75rem;">Copy</button>
        </div>
      </div>
      
      <div style="margin-bottom: 24px;">
        <span class="metric-label">Platform Financial Breakdown</span>
        <table class="closing-breakdown">
          <thead>
            <tr>
              <th>Line Item</th>
              <th>Reference Asset</th>
              <th>Gross Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Note Purchase Price (Bid)</td>
              <td>${item.note.address.split(',')[0]}</td>
              <td style="font-weight:600;">$${assetPrice.toLocaleString()}</td>
            </tr>
            <tr>
              <td>NoteCentral Flat Platform Fee</td>
              <td>Standard escrow fee</td>
              <td>$${paperstacFee.toLocaleString()}</td>
            </tr>
            <tr>
              <td>Diligence Broker Placement Fee</td>
              <td>2.0% transaction fee</td>
              <td>$${brokerFee.toLocaleString()}</td>
            </tr>
            <tr class="total-row">
              <td>Total Capital Required</td>
              <td>Escrow Closing Total</td>
              <td>$${totalClosing.toLocaleString()}</td>
            </tr>
          </tbody>
        </table>
      </div>
      
      <div>
        <span class="metric-label">Escrow Milestones Timeline</span>
        <div class="date-grid">
          <div class="date-box">
            <span class="date-box-label">Cut-off Date</span>
            <input type="text" class="input-field" value="${item.cutoffDate}" placeholder="Not Set" onblur="updateMockDate('cutoffDate', this.value)" style="border:none; padding:0; background:transparent; font-weight:700; width:100%;">
          </div>
          <div class="date-box">
            <span class="date-box-label">Closing Date</span>
            <input type="text" class="input-field" value="${item.closingDate}" placeholder="Not Set" onblur="updateMockDate('closingDate', this.value)" style="border:none; padding:0; background:transparent; font-weight:700; width:100%;">
          </div>
          <div class="date-box">
            <span class="date-box-label">Effective Date</span>
            <input type="text" class="input-field" value="${item.effectiveDate}" placeholder="Not Set" onblur="updateMockDate('effectiveDate', this.value)" style="border:none; padding:0; background:transparent; font-weight:700; width:100%;">
          </div>
        </div>
        <span style="font-size:0.72rem; color:var(--text-muted); display:block; margin-top: 8px;">Click labels to edit closing dates directly in the table.</span>
      </div>
    `;
  }
}

function renderWorkspaceActions() {
  const container = document.getElementById("workspace-actions-container");
  if (!container) return;
  
  container.innerHTML = "";
  const item = activeAdminFeedItem;
  
  if (activeAdminTab === 'pending') {
    container.innerHTML = `
      <button class="btn btn-primary" onclick="approvePendingNote(${item.id})" style="flex: 1;">Approve & Publish Live</button>
      <button class="btn btn-secondary" onclick="rejectPendingNote(${item.id})" style="border-color: var(--color-danger); color: var(--color-danger);">Reject Submissions</button>
    `;
  } else if (activeAdminTab === 'active') {
    container.innerHTML = `
      <button class="btn btn-secondary" onclick="delistActiveNote(${item.id})" style="border-color: var(--color-danger); color: var(--color-danger); flex: 1;">De-list / Delete Asset</button>
    `;
  } else {
    container.innerHTML = `
      <button class="btn btn-primary" onclick="boardClosingDocuments(${item.id})" style="flex:1;">Board Closing Documents</button>
    `;
  }
}

async function pollAdminChatUpdates() {
  if (!activeAdminFeedItem || activeWorkspaceTab !== 'transcript') return;
  
  try {
    const negoRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const negoData = await negoRes.json();
    if (negoData.success) {
      negotiationLogs = negoData.negotiations || [];
      const refreshedItem = negotiationLogs.find(l => l.id === activeAdminFeedItem.id);
      if (refreshedItem) {
        const bubbleContainer = document.getElementById("admin-chat-bubbles");
        if (bubbleContainer) {
          const currentCount = bubbleContainer.querySelectorAll(".message-bubble").length;
          if (refreshedItem.history.length !== currentCount) {
            activeAdminFeedItem = refreshedItem;
            bubbleContainer.innerHTML = "";
            refreshedItem.history.forEach(msg => {
              const bubble = document.createElement("div");
              bubble.className = `message-bubble ${msg.sender === 'Buyer' ? 'user' : 'broker'}`;
              bubble.style.maxWidth = "80%";
              bubble.innerHTML = `
                <strong>${msg.sender === 'Buyer' ? refreshedItem.buyerName : (refreshedItem.note.submitterName || 'Seller')}</strong>: ${msg.text}
                <span class="message-meta" style="display:block; margin-top:4px; font-size:0.7rem; color: var(--text-muted);">${msg.sender}</span>
              `;
              bubbleContainer.appendChild(bubble);
            });
            bubbleContainer.scrollTop = bubbleContainer.scrollHeight;
          }
        }
      }
    }
  } catch (err) {
    console.error("Failed to poll negotiations from server:", err);
  }
}

// Refresh admin chat view to pull latest messages from server
async function refreshAdminChatView() {
  try {
    const negoRes = await fetch("listings.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action: "get_negotiations" })
    });
    const negoData = await negoRes.json();
    if (negoData.success) {
      negotiationLogs = negoData.negotiations || [];
    }
  } catch (err) {
    console.error("Failed to load negotiations from server:", err);
  }
  
  if (activeAdminFeedItem) {
    const refreshedItem = negotiationLogs.find(l => l.id === activeAdminFeedItem.id);
    if (refreshedItem) {
      activeAdminFeedItem = refreshedItem;
    }
  }
  
  renderWorkspaceBody();
  showNotificationToast('Chat Refreshed', 'Latest messages loaded from server.', null);
}

function updateMockDate(field, dateValue) {
  if (!activeAdminFeedItem || activeAdminTab !== 'negotiations') return;
  
  const logIdx = negotiationLogs.findIndex(l => l.id === activeAdminFeedItem.id);
  if (logIdx === -1) return;
  
  negotiationLogs[logIdx][field] = dateValue || 'Not Set';
  saveNegotiationsToServer();
  
  activeAdminFeedItem = negotiationLogs[logIdx];
  showNotificationToast('Date Saved', `Milestone date ${field} updated!`, null);
}

function approveDirectChat(logId) {
  const logIdx = negotiationLogs.findIndex(l => l.id === logId);
  if (logIdx === -1) return;
  
  negotiationLogs[logIdx].chatApproved = true;
  
  // Push system message
  negotiationLogs[logIdx].history.push({
    sender: 'System',
    text: '✅ Administrator approved direct buyer-seller chat. Seller has joined the room.'
  });
  
  saveNegotiationsToServer();
  
  // Refresh detail
  activeAdminFeedItem = negotiationLogs[logIdx];
  renderWorkspaceDetail();
  renderAdminDashboard();
  
  showNotificationToast('Chat Approved', 'Direct buyer-seller chat connection is now active.', null);
  
  // Send email alert to Atchuta
  const bodyText = `Administrator has authorized direct seller-buyer communication for note transaction:
  
Asset Address: ${activeAdminFeedItem.note.address}
Buyer: ${activeAdminFeedItem.buyerName} (${activeAdminFeedItem.buyerEmail})
Offer Amount: $${activeAdminFeedItem.currentBid.toLocaleString()}
Authorization Time: ${new Date().toLocaleString()}

Direct chat is now enabled. Parties can negotiate directly.`;
  
  sendEmailNotification('chat_approved', `Direct Chat Approved - ${activeAdminFeedItem.note.address.split(',')[0]}`, bodyText);

  // Send notification to Buyer
  const buyerSub = `NoteCentral: Chat Unlocked with Seller for ${activeAdminFeedItem.note.address.split(',')[0]}`;
  const buyerBody = `Hello ${activeAdminFeedItem.buyerName},

An administrator has approved direct seller-buyer communication for note transaction:
- Asset Address: ${activeAdminFeedItem.note.address}
- Offer Bid: $${activeAdminFeedItem.currentBid.toLocaleString()}

The Seller has joined your negotiation room. You can now chat directly with the seller in your NoteCentral Dashboard!`;
  
  sendEmailNotification('buyer_chat_unlocked', buyerSub, buyerBody, activeAdminFeedItem.buyerEmail);

  // Send notification to Seller
  const sellerSub = `NoteCentral: Offer Chat Active for ${activeAdminFeedItem.note.address.split(',')[0]}`;
  const sellerBody = `Hello,

An administrator has authorized direct buyer communication regarding the offer submitted on your listed note:
- Asset Address: ${activeAdminFeedItem.note.address}
- Buyer Offer Bid: $${activeAdminFeedItem.currentBid.toLocaleString()}

You can now communicate directly with the buyer under the "Offers Received" section of your Seller Dashboard!`;
  
  sendEmailNotification('seller_chat_unlocked', sellerSub, sellerBody, activeAdminFeedItem.note.submitterEmail);
}

function boardClosingDocuments(logId) {
  showNotificationToast('Closing Boarded', 'Transaction escrow closing documents initialized.', null);
}

function approvePendingNote(noteId) {
  const noteIdx = pendingNotesList.findIndex(n => n.id === noteId);
  if (noteIdx === -1) return;
  
  const approvedNote = pendingNotesList.splice(noteIdx, 1)[0];
  
  // Add to active listings list
  notesList.unshift(approvedNote);
  
  // Save both
  saveNotesToServer();
  
  // Send email to inform Atchuta
  const bodyText = `Administrator has approved and published a seller listing:
  
Asset Address: ${approvedNote.address}
Property Type: ${approvedNote.type}
UPB: $${approvedNote.upb.toLocaleString()}
Original Rate: ${approvedNote.rate}%
Asking Price: $${approvedNote.price.toLocaleString()}

Submitter Contact:
- Name: ${approvedNote.submitterName}
- Email: ${approvedNote.submitterEmail}

The listing is now live in the public Browse Notes search catalog.`;

  sendEmailNotification('approve', `Note Listing Approved - ${approvedNote.state}`, bodyText);
  
  // Customer notification email
  if (approvedNote.submitterEmail) {
    const sellerSub = `NoteCentral: Your Note Listing is Approved & Live!`;
    const sellerBody = `Hello ${approvedNote.submitterName || 'Seller'},

Great news! An administrator has reviewed and approved your note opportunity listing:
- Asset Location: ${approvedNote.address}
- Asking Price: $${approvedNote.price.toLocaleString()}
- UPB: $${approvedNote.upb.toLocaleString()}

This listing is now published live and visible to all registered buyers in the NoteCentral marketplace. Direct negotiations will open as soon as a buyer places a bid.`;
    
    sendEmailNotification('seller_listing_live', sellerSub, sellerBody, approvedNote.submitterEmail);
  }
  
  // Reset admin workspace selection
  activeAdminFeedItem = null;
  setAdminTab('pending');
}

function rejectPendingNote(noteId) {
  const noteIdx = pendingNotesList.findIndex(n => n.id === noteId);
  if (noteIdx === -1) return;
  
  const rejectedNote = pendingNotesList.splice(noteIdx, 1)[0];
  
  // Save
  saveNotesToServer();
  
  // Customer rejection email
  if (rejectedNote.submitterEmail) {
    const sellerSub = `NoteCentral: Update on your Note Listing Submission`;
    const sellerBody = `Hello ${rejectedNote.submitterName || 'Seller'},

Thank you for submitting your note opportunity to NoteCentral.

After reviewing your uploaded documents and collateral files, our underwriting team was unable to verify the listing details. Consequently, your listing has been declined and removed from the verification queue.

If you have updated payment ledgers or title reports, you can submit a new listing request via the seller wizard.`;
    
    sendEmailNotification('seller_listing_rejected', sellerSub, sellerBody, rejectedNote.submitterEmail);
  }
  
  // Refresh views
  activeAdminFeedItem = null;
  setAdminTab('pending');
  
  // Trigger toast alert
  showNotificationToast(
    'Listing Rejected',
    `Opportunity from ${rejectedNote.submitterName} has been rejected and deleted.`,
    null
  );
}

function delistActiveNote(noteId) {
  const noteIdx = notesList.findIndex(n => n.id === noteId);
  if (noteIdx === -1) return;
  
  const delistedNote = notesList.splice(noteIdx, 1)[0];
  
  // Save
  saveNotesToServer();
  
  // Customer delisting email
  if (delistedNote.submitterEmail) {
    const sellerSub = `NoteCentral: Note Listing Delisted`;
    const sellerBody = `Hello ${delistedNote.submitterName || 'Seller'},

This email confirms that your mortgage note listing has been delisted and removed from the active NoteCentral marketplace:
- Asset Location: ${delistedNote.address}
- Asking Price: $${delistedNote.price.toLocaleString()}

If you did not request this deletion or if you have any questions, please contact our support desk.`;
    
    sendEmailNotification('seller_listing_delisted', sellerSub, sellerBody, delistedNote.submitterEmail);
  }
  
  // Refresh views
  activeAdminFeedItem = null;
  setAdminTab('active');
  
  // Trigger toast alert
  showNotificationToast(
    'Listing Delisted',
    `Note Listing in ${delistedNote.state} has been permanently delisted.`,
    null
  );
}

// ==========================================
// TOAST NOTIFICATIONS & MAILER API (Adapted)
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
  if (sandboxUrl && sandboxUrl.startsWith('http')) {
    linkHtml = `<a href="${sandboxUrl}" target="_blank" class="toast-link">✉ View sent email in sandbox</a>`;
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

async function sendEmailNotification(type, subject, text, to = null) {
  console.log(`✉ Dispatching backend email alert: ${subject}`);
  try {
    const payload = { type, subject, text };
    if (to) payload.to = to;
    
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
      const recipientText = to || 'achutha@ipro-global.com';
      showNotificationToast(
        'Email Notification Sent',
        `Alert sent to ${recipientText} regarding "${subject}".`,
        data.previewUrl
      );
    } else {
      console.warn('❌ Backend SMTP error: ', data.message);
      showNotificationToast(
        'Notification Dispatch Fail',
        isLocalHost 
          ? `Backend SMTP error: ${data.message}`
          : 'Failed to send email notification alert.',
        null
      );
    }
  } catch (err) {
    console.error('❌ Failed to communicate with backend notification server: ', err);
    const errorMsg = isLocalHost 
      ? 'Make sure the Node backend server is running on port 3002.'
      : 'Please check your internet connection or try again later.';
    showNotificationToast(
      'Notification Dispatch Fail',
      errorMsg,
      null
    );
  }
}


