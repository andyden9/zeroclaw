/* ═══════════════════════════════════════════════════════════════
   ZeroClaw Chat Frontend — app.js
   ═══════════════════════════════════════════════════════════════ */

const API_BASE = '/api';
const STORAGE_KEY_TOKEN = 'zeroclaw_bearer_token';
const STORAGE_KEY_MESSAGES = 'zeroclaw_messages';

// ── Markdown Renderer (lightweight, no dependencies) ────────
const Markdown = {
    render(text) {
        if (!text) return '';
        let html = this.escapeHtml(text);

        // Code blocks (``` ... ```)
        html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
            return `<pre><code class="lang-${lang}">${code.trim()}</code></pre>`;
        });

        // Inline code
        html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

        // Bold
        html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

        // Italic
        html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');

        // Links
        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

        // Line breaks → paragraphs
        html = html
            .split(/\n\n+/)
            .map(p => p.trim())
            .filter(p => p && !p.startsWith('<pre>'))
            .map(p => {
                if (p.startsWith('<pre>')) return p;
                return `<p>${p.replace(/\n/g, '<br>')}</p>`;
            })
            .join('');

        // Handle standalone pre blocks
        html = html.replace(/<\/pre><p>/g, '</pre>').replace(/<\/p><pre>/g, '<pre>');

        return html || `<p>${this.escapeHtml(text)}</p>`;
    },

    escapeHtml(str) {
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
        return str.replace(/[&<>"']/g, c => map[c]);
    }
};

// ── API Client ──────────────────────────────────────────────
class ZeroClawClient {
    constructor() {
        this.token = localStorage.getItem(STORAGE_KEY_TOKEN);
    }

    get isAuthenticated() {
        return !!this.token;
    }

    setToken(token) {
        this.token = token;
        localStorage.setItem(STORAGE_KEY_TOKEN, token);
    }

    clearToken() {
        this.token = null;
        localStorage.removeItem(STORAGE_KEY_TOKEN);
    }

    async pair(code) {
        const res = await fetch(`${API_BASE}/pair`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Pairing-Code': code.trim(),
            },
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.error || `Pairing failed (${res.status})`);
        }
        if (data.token) {
            this.setToken(data.token);
        }
        return data;
    }

    async sendMessage(message) {
        const headers = { 'Content-Type': 'application/json' };
        if (this.token) {
            headers['Authorization'] = `Bearer ${this.token}`;
        }
        headers['X-Idempotency-Key'] = crypto.randomUUID();

        const res = await fetch(`${API_BASE}/webhook`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ message }),
        });

        const data = await res.json();
        if (!res.ok) {
            if (res.status === 401) {
                this.clearToken();
                throw new Error('AUTH_EXPIRED');
            }
            throw new Error(data.error || `Request failed (${res.status})`);
        }
        return data;
    }

    async healthCheck() {
        try {
            const res = await fetch(`${API_BASE}/health`);
            if (!res.ok) return null;
            return await res.json();
        } catch {
            return null;
        }
    }
}

// ── Message Store ───────────────────────────────────────────
class MessageStore {
    constructor() {
        this.messages = this.load();
    }

    load() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY_MESSAGES) || '[]');
        } catch {
            return [];
        }
    }

    save() {
        // Keep last 200 messages
        const toSave = this.messages.slice(-200);
        localStorage.setItem(STORAGE_KEY_MESSAGES, JSON.stringify(toSave));
    }

    add(role, content, model) {
        this.messages.push({ role, content, model, timestamp: Date.now() });
        this.save();
    }

    clear() {
        this.messages = [];
        localStorage.removeItem(STORAGE_KEY_MESSAGES);
    }
}

// ── Main Application ────────────────────────────────────────
class App {
    constructor() {
        this.client = new ZeroClawClient();
        this.store = new MessageStore();
        this.isSending = false;

        // DOM refs
        this.pairingScreen = document.getElementById('pairing-screen');
        this.chatScreen = document.getElementById('chat-screen');
        this.pairingInput = document.getElementById('pairing-code');
        this.pairingSubmit = document.getElementById('pairing-submit');
        this.pairingError = document.getElementById('pairing-error');
        this.chatMessages = document.getElementById('chat-messages');
        this.chatInput = document.getElementById('chat-input');
        this.sendButton = document.getElementById('btn-send');
        this.clearButton = document.getElementById('btn-clear');
        this.disconnectButton = document.getElementById('btn-disconnect');
        this.headerStatus = document.getElementById('header-status');
        this.modelBadge = document.getElementById('model-badge');

        this.init();
    }

    init() {
        // Event listeners
        this.pairingSubmit.addEventListener('click', () => this.handlePair());
        this.pairingInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') this.handlePair();
        });

        this.sendButton.addEventListener('click', () => this.handleSend());
        this.chatInput.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.handleSend();
            }
        });

        this.chatInput.addEventListener('input', () => {
            this.autoResize();
            this.sendButton.disabled = !this.chatInput.value.trim() || this.isSending;
        });

        this.clearButton.addEventListener('click', () => this.handleClear());
        this.disconnectButton.addEventListener('click', () => this.handleDisconnect());

        // Check auth state
        if (this.client.isAuthenticated) {
            this.showChat();
            this.renderStoredMessages();
            this.checkHealth();
        } else {
            this.showPairing();
            // Try health check to see if pairing is even required
            this.checkPairingRequired();
        }

        // Periodic health check
        setInterval(() => {
            if (this.client.isAuthenticated) this.checkHealth();
        }, 30_000);
    }

    // ── Screen Management ───────────────────────────────
    showPairing() {
        this.pairingScreen.classList.remove('hidden');
        this.chatScreen.classList.add('hidden');
        setTimeout(() => this.pairingInput.focus(), 100);
    }

    showChat() {
        this.pairingScreen.classList.add('hidden');
        this.chatScreen.classList.remove('hidden');
        setTimeout(() => this.chatInput.focus(), 100);
    }

    // ── Pairing Flow ────────────────────────────────────
    async checkPairingRequired() {
        const health = await this.client.healthCheck();
        if (health && !health.paired && health.status === 'ok') {
            // Server doesn't require pairing — auto-connect
            this.showChat();
            this.setStatus('connected');
        }
    }

    async handlePair() {
        const code = this.pairingInput.value.trim();
        if (!code) return;

        this.setPairingLoading(true);
        this.pairingError.classList.add('hidden');

        try {
            await this.client.pair(code);
            this.showChat();
            this.setStatus('connected');
            this.checkHealth();
        } catch (err) {
            this.pairingError.textContent = err.message;
            this.pairingError.classList.remove('hidden');
            this.pairingInput.select();
        } finally {
            this.setPairingLoading(false);
        }
    }

    setPairingLoading(loading) {
        this.pairingSubmit.disabled = loading;
        this.pairingSubmit.querySelector('.button-text').classList.toggle('hidden', loading);
        this.pairingSubmit.querySelector('.button-spinner').classList.toggle('hidden', !loading);
    }

    // ── Chat Operations ─────────────────────────────────
    async handleSend() {
        const text = this.chatInput.value.trim();
        if (!text || this.isSending) return;

        this.isSending = true;
        this.sendButton.disabled = true;
        this.chatInput.value = '';
        this.autoResize();

        // Add user message
        this.addMessage('user', text);
        this.store.add('user', text);

        // Show thinking indicator
        const thinkingEl = this.addThinking();

        try {
            this.setStatus('connecting');
            const data = await this.client.sendMessage(text);
            
            thinkingEl.remove();
            this.addMessage('assistant', data.response);
            this.store.add('assistant', data.response, data.model);

            if (data.model) {
                this.modelBadge.textContent = data.model;
            }
            this.setStatus('connected');
        } catch (err) {
            thinkingEl.remove();

            if (err.message === 'AUTH_EXPIRED') {
                this.showToast('Session expired. Please reconnect.');
                this.handleDisconnect();
                return;
            }

            this.addMessage('error', `Error: ${err.message}`);
            this.setStatus('error');
            setTimeout(() => this.setStatus('connected'), 3000);
        } finally {
            this.isSending = false;
            this.sendButton.disabled = !this.chatInput.value.trim();
            this.chatInput.focus();
        }
    }

    handleClear() {
        this.store.clear();
        this.chatMessages.innerHTML = `
            <div class="welcome-message">
                <div class="welcome-icon">🦀</div>
                <h2>Welcome to ZeroClaw</h2>
                <p>Your lightweight AI assistant is ready. Type a message to get started.</p>
            </div>
        `;
    }

    handleDisconnect() {
        this.client.clearToken();
        this.store.clear();
        this.chatMessages.innerHTML = '';
        this.showPairing();
    }

    // ── Message Rendering ───────────────────────────────
    addMessage(role, content) {
        // Remove welcome message if present
        const welcome = this.chatMessages.querySelector('.welcome-message');
        if (welcome) welcome.remove();

        const msg = document.createElement('div');
        msg.className = `message message-${role === 'error' ? 'assistant' : role}`;

        const avatar = role === 'user' ? '👤' : '🦀';
        const rendered = role === 'error'
            ? `<p style="color:var(--error)">${Markdown.escapeHtml(content)}</p>`
            : Markdown.render(content);

        msg.innerHTML = `
            <div class="message-avatar">${avatar}</div>
            <div class="message-content">${rendered}</div>
        `;

        this.chatMessages.appendChild(msg);
        this.scrollToBottom();
        return msg;
    }

    addThinking() {
        const welcome = this.chatMessages.querySelector('.welcome-message');
        if (welcome) welcome.remove();

        const msg = document.createElement('div');
        msg.className = 'message message-assistant';
        msg.innerHTML = `
            <div class="message-avatar">🦀</div>
            <div class="message-content">
                <div class="thinking-indicator">
                    <div class="thinking-dot"></div>
                    <div class="thinking-dot"></div>
                    <div class="thinking-dot"></div>
                </div>
            </div>
        `;
        this.chatMessages.appendChild(msg);
        this.scrollToBottom();
        return msg;
    }

    renderStoredMessages() {
        if (this.store.messages.length === 0) return;

        const welcome = this.chatMessages.querySelector('.welcome-message');
        if (welcome) welcome.remove();

        for (const msg of this.store.messages) {
            this.addMessage(msg.role, msg.content);
        }

        if (this.store.messages.length > 0) {
            const lastAssistant = [...this.store.messages].reverse().find(m => m.model);
            if (lastAssistant?.model) {
                this.modelBadge.textContent = lastAssistant.model;
            }
        }
    }

    // ── UI Helpers ───────────────────────────────────────
    setStatus(status) {
        const el = this.headerStatus;
        el.className = `header-status status-${status}`;
        const labels = {
            connected: 'Connected',
            connecting: 'Sending...',
            error: 'Error',
        };
        el.textContent = labels[status] || status;
    }

    scrollToBottom() {
        requestAnimationFrame(() => {
            this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
        });
    }

    autoResize() {
        const el = this.chatInput;
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 150) + 'px';
    }

    async checkHealth() {
        const health = await this.client.healthCheck();
        if (health) {
            this.setStatus('connected');
        } else {
            this.setStatus('error');
        }
    }

    showToast(message) {
        const existing = document.querySelector('.toast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.textContent = message;
        document.body.appendChild(toast);

        requestAnimationFrame(() => toast.classList.add('visible'));
        setTimeout(() => {
            toast.classList.remove('visible');
            setTimeout(() => toast.remove(), 300);
        }, 4000);
    }
}

// ── Bootstrap ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => new App());
