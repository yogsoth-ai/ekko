;(() => {
  'use strict';

  const KEYWORDS = new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'def', 'default',
    'elif', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'fn', 'for', 'from', 'func',
    'function', 'go', 'if', 'impl', 'import', 'in', 'interface', 'let', 'match', 'mut', 'new',
    'nil', 'None', 'null', 'package', 'pub', 'raise', 'return', 'select', 'self', 'struct',
    'switch', 'this', 'throw', 'true', 'True', 'False', 'try', 'type', 'typeof', 'undefined',
    'use', 'var', 'void', 'while', 'with', 'yield', 'local', 'then', 'fi', 'done', 'esac',
  ]);

  function tokenizeCodeLine(line, lang) {
    const out = [];
    const l = (lang || '').toLowerCase();
    const isHashComment = l === 'py' || l === 'python' || l === 'sh' || l === 'bash' || l === 'zsh' || l === 'yaml' || l === 'yml' || l === 'toml';
    const isDiff = l === 'diff' || l === 'patch';
    if (isDiff) {
      if (line.startsWith('+') && !line.startsWith('+++')) return [{ type: 'hl-string', text: line }];
      if (line.startsWith('-') && !line.startsWith('---')) return [{ type: 'hl-keyword', text: line }];
      if (line.startsWith('@@')) return [{ type: 'hl-number', text: line }];
    }
    const tokenRe = isHashComment
      ? /(#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : /(\/\/.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

    let pos = 0;
    let m;
    while ((m = tokenRe.exec(line)) !== null) {
      if (m.index > pos) out.push({ type: '', text: line.slice(pos, m.index) });
      if (m[1]) out.push({ type: 'hl-comment', text: m[1] });
      else if (m[2]) out.push({ type: 'hl-string', text: m[2] });
      else if (m[3]) out.push({ type: 'hl-number', text: m[3] });
      else if (m[4]) out.push({ type: KEYWORDS.has(m[4]) ? 'hl-keyword' : '', text: m[4] });
      pos = tokenRe.lastIndex;
    }
    if (pos < line.length) out.push({ type: '', text: line.slice(pos) });
    return out;
  }

  function tokenizeInlineMarkdown(text) {
    const out = [];
    // Order matters: inline code first, then bold, italic, links, @mentions
    const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\([^)\n]+\))|((?:^|[\s([{"'，。：；！？])@[A-Za-z0-9][A-Za-z0-9._-]{0,31})/g;
    let pos = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > pos) out.push({ type: '', text: text.slice(pos, m.index) });
      if (m[1]) {
        out.push({ type: 'md-inline', text: m[1] });
      } else if (m[2]) {
        out.push({ type: 'md-bold', text: m[2] });
      } else if (m[3]) {
        out.push({ type: 'md-italic', text: m[3] });
      } else if (m[4]) {
        out.push({ type: 'md-link', text: m[4] });
      } else if (m[5]) {
        const at = m[5].indexOf('@');
        if (at > 0) out.push({ type: '', text: m[5].slice(0, at) });
        out.push({ type: 'md-mention', text: m[5].slice(at) });
      }
      pos = re.lastIndex;
    }
    if (pos < text.length) out.push({ type: '', text: text.slice(pos) });
    return out;
  }

  function tokenizeMarkdown(source) {
    const text = String(source || '');
    const lines = text.split('\n');
    const tokens = [];
    let inFence = false;
    let fenceLang = '';
    let fenceMarker = '';

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (i > 0) tokens.push({ type: '', text: '\n' });

      const openMatch = !inFence && line.match(/^(\s*)(`{3,}|~{3,})([^\s`~]*)(.*)$/);
      if (openMatch) {
        inFence = true;
        fenceMarker = openMatch[2][0].repeat(openMatch[2].length);
        fenceLang = openMatch[3] || '';
        tokens.push({ type: 'hl-fence', text: line });
        continue;
      }

      if (inFence) {
        const closeRe = new RegExp('^\\s*' + fenceMarker[0] + '{' + fenceMarker.length + ',}\\s*$');
        if (closeRe.test(line)) {
          inFence = false;
          fenceLang = '';
          fenceMarker = '';
          tokens.push({ type: 'hl-fence', text: line });
          continue;
        }
        for (const t of tokenizeCodeLine(line, fenceLang)) tokens.push(t);
        continue;
      }

      // Headings (keep `#` markers visible — lossless non-preview)
      if (/^\s*#{1,6}\s+/.test(line)) {
        tokens.push({ type: 'md-heading', text: line });
        continue;
      }

      // Blockquotes
      const quoteMatch = line.match(/^(\s*>\s?)(.*)$/);
      if (quoteMatch) {
        tokens.push({ type: 'md-quote', text: quoteMatch[1] });
        for (const t of tokenizeInlineMarkdown(quoteMatch[2])) {
          tokens.push({ type: t.type || 'md-quote', text: t.text });
        }
        continue;
      }

      // Lists (- / * / + / 1.)
      const listMatch = line.match(/^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/);
      if (listMatch) {
        tokens.push({ type: 'md-list', text: listMatch[1] });
        for (const t of tokenizeInlineMarkdown(listMatch[2])) tokens.push(t);
        continue;
      }

      for (const t of tokenizeInlineMarkdown(line)) tokens.push(t);
    }

    return tokens;
  }

  function renderMarkdownOverlay(container, source) {
    const frag = container.ownerDocument.createDocumentFragment();
    const tokens = tokenizeMarkdown(source);
    for (const tok of tokens) {
      if (!tok.text) continue;
      if (!tok.type) {
        frag.appendChild(container.ownerDocument.createTextNode(tok.text));
      } else {
        const span = container.ownerDocument.createElement('span');
        span.className = tok.type;
        span.textContent = tok.text;
        frag.appendChild(span);
      }
    }
    if (String(source || '').endsWith('\n')) {
      frag.appendChild(container.ownerDocument.createTextNode(' '));
    }
    container.replaceChildren(frag);
  }

  const api = { tokenizeMarkdown, renderMarkdownOverlay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.EkkoV3Markdown = api;
})();
