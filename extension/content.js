/* ===================================================
   AutoClick 助手 - Content Script
   核心：页面框选点击模式 + 方案管理 + 自动点击
   =================================================== */
(function () {
  'use strict';

  // 防止同一页面重复注入。再次点击扩展图标时由消息监听器切换显隐。
  if (window.__AUTOCLICK_ASSISTANT_LOADED__) return;
  window.__AUTOCLICK_ASSISTANT_LOADED__ = true;

  // ============ 常量 ============
  var DEFAULT_INTERVAL_SEC = 180; // 默认 3 分钟 = 180 秒
  var STORAGE_KEY_POS = 'ac_panel_pos';
  var STORAGE_KEY_LANG = 'ac_lang';
  var STORAGE_KEY_THEME = 'ac_theme';
  var HIGHLIGHT_Z = 2147483646;

  // ============ 国际化 ============
  var LANG = 'zh'; // 默认中文
  var THEME = 'dark'; // 默认夜间模式
  var i18n = {
    zh: {
      title: 'AutoClick',
      off: '关闭',
      on: '运行',
      autoClick: '自动点击',
      random: '随机',
      scheme: '方案',
      noScheme: '-- 暂无方案 --',
      pickTarget: '选取目标',
      next: '下次点击',
      clicks: '点击次数',
      uptime: '运行时长',
      pinTitle: '固定位置',
      unpinTitle: '解除固定',
      collapseTitle: '收起面板',
      expandTitle: '展开面板',
      closeTitle: '关闭面板',
      themeLightTitle: '切换到白天模式',
      themeDarkTitle: '切换到夜间模式',
      langLabel: 'En',
      schemePlaceholder: '方案名(可选)',
      schemePlaceholderDefault: '方案名(默认: {name})',
      hintPickMode: '框选模式：移动鼠标 → 滚轮穿透 → 点击确认',
      hintPickCancel: '已取消框选',
      hintPickHintBar: '点击 · 滚轮穿透 · ESC',
      hintElementSelected: '已选取元素，输入方案名后点击 ✓ 保存',
      hintSchemeSaved: '方案「{name}」已保存并激活',
      hintSchemeDeleted: '方案「{name}」已删除',
      hintCurrentScheme: '当前方案：「{name}」',
      hintNoSchemePick: '点击「选取目标」选取页面上的目标元素',
      hintRunning: '自动点击运行中...',
      hintPleasePick: '请先框选一个目标按钮',
      hintTargetNotFound: '未找到目标按钮，请重新框选',
      saveBtn: '✓',
      cancelBtn: '✗',
      deleteTitle: '删除方案',
      pickTitle: '选取页面上的目标元素',
      randomRangePrefix: '±'
    },
    en: {
      title: 'AutoClick',
      off: 'OFF',
      on: 'ON',
      autoClick: 'Auto Click',
      random: 'Random',
      scheme: 'Scheme',
      noScheme: '-- No scheme --',
      pickTarget: 'Pick Target',
      next: 'Next',
      clicks: 'Clicks',
      uptime: 'Uptime',
      pinTitle: 'Pin position',
      unpinTitle: 'Unpin',
      collapseTitle: 'Collapse panel',
      expandTitle: 'Expand panel',
      closeTitle: 'Close panel',
      themeLightTitle: 'Switch to light mode',
      themeDarkTitle: 'Switch to dark mode',
      langLabel: '中',
      schemePlaceholder: 'Scheme name',
      schemePlaceholderDefault: 'Name (default: {name})',
      hintPickMode: 'Pick mode: Move → Scroll → Click',
      hintPickCancel: 'Pick cancelled',
      hintPickHintBar: 'Click · Scroll · ESC',
      hintElementSelected: 'Element selected, enter name and click ✓ to save',
      hintSchemeSaved: 'Scheme "{name}" saved & activated',
      hintSchemeDeleted: 'Scheme "{name}" deleted',
      hintCurrentScheme: 'Active: "{name}"',
      hintNoSchemePick: 'Click "Pick Target" to select an element',
      hintRunning: 'Auto clicking...',
      hintPleasePick: 'Please pick a target first',
      hintTargetNotFound: 'Target not found, please re-pick',
      saveBtn: '✓',
      cancelBtn: '✗',
      deleteTitle: 'Delete scheme',
      pickTitle: 'Pick an element on page',
      randomRangePrefix: '±'
    }
  };

  function t(key, data) {
    var str = (i18n[LANG] && i18n[LANG][key]) || (i18n.zh[key]) || key;
    if (data) {
      Object.keys(data).forEach(function (k) {
        str = str.replace('{' + k + '}', data[k]);
      });
    }
    return str;
  }

  // ============ 存储抽象 ============
  var storage = {
    async get(keys) {
      var keyList = Array.isArray(keys) ? keys : [keys];
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        try {
          return await new Promise(function (resolve) {
            chrome.storage.local.get(keyList, resolve);
          });
        } catch (_) { /* fallback */ }
      }
      var result = {};
      for (var k of keyList) {
        try {
          var raw = localStorage.getItem('ac_' + k);
          result[k] = raw ? JSON.parse(raw) : null;
        } catch (_) { result[k] = null; }
      }
      return result;
    },
    async set(data) {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        try {
          await new Promise(function (resolve) {
            chrome.storage.local.set(data, resolve);
          });
          return;
        } catch (_) { /* fallback */ }
      }
      for (var [k, v] of Object.entries(data)) {
        try { localStorage.setItem('ac_' + k, JSON.stringify(v)); } catch (_) { /* ignore */ }
      }
    }
  };

  // ============ 状态 ============
  var schemes = [];
  var activeSchemeId = null;
  var isActive = false;
  var intervalSec = DEFAULT_INTERVAL_SEC;   // 当前设定的间隔（秒）
  var randomRangeSec = 0;                    // 随机偏移范围（秒）
  var nextIntervalSec = DEFAULT_INTERVAL_SEC; // 下一次实际间隔（含随机）
  var countdownSec = 0;
  var clickCount = 0;
  var activeStartTime = null;
  var totalActiveMs = 0;
  var countdownTimer = null;
  var nextClickAt = null;
  var taskStartedAt = null;
  var isPinned = false;
  var isCollapsed = false;

  // 框选模式状态
  var isPickMode = false;
  var hoverOverlay = null;
  var pickHintBar = null;

  // ============ DOM 引用 ============
  var panel, toggleBtn, intervalHInput, intervalMInput, intervalSInput;
  var randomToggleBtn, randomRangeInput, randomRow;
  var countdownEl, countEl, durationEl, statusDot, statusTag, hintEl;
  var schemeSelect, pickBtn, deleteSchemeBtn;
  var pendingPickData = null;

  function saveTaskState(running) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    var state = running ? {
      running: true, activeSchemeId: activeSchemeId, intervalSec: intervalSec,
      randomRangeSec: randomRangeSec, nextClickAt: nextClickAt,
      taskStartedAt: taskStartedAt, clickCount: clickCount
    } : { running: false };
    chrome.runtime.sendMessage({ type: 'AC_SAVE_TASK_STATE', state: state }).catch(function () {});
  }

  async function restoreTaskState() {
    try {
      var response = await chrome.runtime.sendMessage({ type: 'AC_GET_TASK_STATE' });
      var state = response && response.state;
      if (!state || !state.running || !schemes.some(function (s) { return s.id === state.activeSchemeId; })) return;
      activeSchemeId = state.activeSchemeId;
      intervalSec = Math.max(1, Number(state.intervalSec) || DEFAULT_INTERVAL_SEC);
      randomRangeSec = Math.max(0, Number(state.randomRangeSec) || 0);
      nextClickAt = Number(state.nextClickAt) || Date.now() + intervalSec * 1000;
      taskStartedAt = Number(state.taskStartedAt) || Date.now();
      clickCount = Math.max(0, Number(state.clickCount) || 0);
      writeIntervalSec(intervalSec);
      randomRangeInput.value = randomRangeSec || 30;
      randomToggleBtn.classList.toggle('ac-active', randomRangeSec > 0);
      randomRow.style.display = randomRangeSec > 0 ? 'flex' : 'none';
      updateSchemeSelect();
      activateTaskUI();
      countdownSec = Math.max(0, Math.ceil((nextClickAt - Date.now()) / 1000));
      updateCountdownDisplay();
      updateStats();
      countdownTimer = setInterval(tick, 1000);
      updateHint(t('hintRunning'));
    } catch (_) { /* ignore */ }
  }

  function activateTaskUI() {
    isActive = true;
    activeStartTime = taskStartedAt || Date.now();
    intervalHInput.disabled = intervalMInput.disabled = intervalSInput.disabled = true;
    randomToggleBtn.disabled = randomRangeInput.disabled = true;
    toggleBtn.classList.add('ac-active');
    statusDot.classList.add('ac-active');
    statusTag.textContent = t('on');
    statusTag.className = 'ac-status-tag ac-on';
  }

  // ============ 方案持久化 ============
  async function loadSchemes() {
    var result = await storage.get(['ac_schemes', 'ac_active_id']);
    schemes = result.ac_schemes || [];
    activeSchemeId = result.ac_active_id || null;
    if (activeSchemeId && !schemes.find(function (s) { return s.id === activeSchemeId; })) {
      activeSchemeId = schemes.length > 0 ? schemes[0].id : null;
    }
  }

  async function saveSchemes() {
    await storage.set({
      ac_schemes: schemes,
      ac_active_id: activeSchemeId
    });
  }

  function addScheme(cssPath, displayText, tagName, rect, framePath) {
    var nameInput = document.getElementById('ac-scheme-name');
    var name = (nameInput ? nameInput.value.trim() : '') || displayText;
    var scheme = {
      id: 'sc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      cssPath: cssPath,
      framePath: Array.isArray(framePath) ? framePath : [],
      displayText: displayText,
      tagName: tagName,
      displayName: name.length > 24 ? name.substring(0, 22) + '...' : name,
      rect: rect ? { w: Math.round(rect.width), h: Math.round(rect.height) } : null
    };
    schemes.push(scheme);
    activeSchemeId = scheme.id;
    saveSchemes();
    updateSchemeSelect();
    return scheme;
  }

  function showSaveRow(defaultName) {
    var saveRow = document.getElementById('ac-save-row');
    var nameInput = document.getElementById('ac-scheme-name');
    if (saveRow) {
      saveRow.style.display = 'flex';
      if (nameInput) {
        nameInput.value = '';
        nameInput.placeholder = defaultName ? '方案名(默认: ' + defaultName + ')' : '方案名(可选)';
        nameInput.focus();
      }
    }
    updateHint(t('hintElementSelected'));
  }

  function hideSaveRow() {
    var saveRow = document.getElementById('ac-save-row');
    if (saveRow) saveRow.style.display = 'none';
    pendingPickData = null;
  }

  function onSavePending() {
    if (!pendingPickData) return;
    var d = pendingPickData;
    var scheme = addScheme(d.cssPath, d.displayText, d.tagName, d.rect, d.framePath);
    hideSaveRow();
    updateHint(t('hintSchemeSaved', { name: scheme.displayName }));
  }

  function deleteScheme(id) {
    schemes = schemes.filter(function (s) { return s.id !== id; });
    if (activeSchemeId === id) {
      activeSchemeId = schemes.length > 0 ? schemes[0].id : null;
    }
    saveSchemes();
    updateSchemeSelect();
    updateHintForScheme();
  }

  function getActiveScheme() {
    return schemes.find(function (s) { return s.id === activeSchemeId; }) || null;
  }

  // ============ CSS 路径生成 ============
  function getCssPath(el) {
    var doc = el && el.ownerDocument;
    if (!el || !doc || el === doc.body || el === doc.documentElement) return '';
    var parts = [];
    var node = el;
    while (node && node !== doc.body && node !== doc.documentElement) {
      var selector = node.tagName.toLowerCase();
      if (node.id) {
        try {
          selector += '#' + CSS.escape(node.id);
        } catch (_) {
          selector += '[id="' + node.id + '"]';
        }
        parts.unshift(selector);
        break;
      }
      var parent = node.parentElement;
      if (parent) {
        var siblings = Array.from(parent.children).filter(function (c) { return c.tagName === node.tagName; });
        if (siblings.length > 1) {
          var idx = siblings.indexOf(node) + 1;
          selector += ':nth-of-type(' + idx + ')';
        }
      }
      parts.unshift(selector);
      node = parent;
    }
    return parts.join(' > ');
  }

  function getFramePath(doc) {
    var path = [];
    var currentWindow = doc.defaultView;
    while (currentWindow && currentWindow !== window.top) {
      var frame;
      try { frame = currentWindow.frameElement; } catch (_) { return null; }
      if (!frame) return null;
      var selector = getCssPath(frame);
      if (!selector) return null;
      path.unshift(selector);
      currentWindow = frame.ownerDocument.defaultView;
    }
    return path;
  }

  function getDocumentForScheme(scheme) {
    var doc = document;
    var framePath = Array.isArray(scheme.framePath) ? scheme.framePath : [];
    try {
      for (var i = 0; i < framePath.length; i++) {
        var frame = doc.querySelector(framePath[i]);
        if (!frame || !frame.contentDocument) return null;
        doc = frame.contentDocument;
      }
      return doc;
    } catch (_) { return null; }
  }

  // ============ 查找目标元素（自动点击用） ============
  function findTargetElement() {
    var scheme = getActiveScheme();
    if (!scheme) return null;
    var targetDocument = getDocumentForScheme(scheme);
    if (!targetDocument) return null;
    if (scheme.cssPath) {
      try {
        var el = targetDocument.querySelector(scheme.cssPath);
        if (el && isElementVisible(el)) return el;
      } catch (_) { /* invalid selector, fallback */ }
    }
    return null;
  }

  function isElementVisible(el) {
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    var style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  // ============ 时间输入辅助 ============
  // 从 h/m/s 输入框读取总秒数
  function readIntervalSec() {
    var h = parseInt(intervalHInput.value, 10) || 0;
    var m = parseInt(intervalMInput.value, 10) || 0;
    var s = parseInt(intervalSInput.value, 10) || 0;
    return Math.max(1, h * 3600 + m * 60 + s);
  }

  // 将总秒数写入 h/m/s 输入框
  function writeIntervalSec(totalSec) {
    totalSec = Math.max(0, totalSec);
    var h = Math.floor(totalSec / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    intervalHInput.value = h;
    intervalMInput.value = m;
    intervalSInput.value = s;
  }

  // 计算下一次间隔（含随机偏移）
  function calcNextInterval() {
    if (randomRangeSec > 0) {
      var offset = Math.floor(Math.random() * (randomRangeSec * 2 + 1)) - randomRangeSec;
      return Math.max(1, intervalSec + offset);
    }
    return intervalSec;
  }

  // ============ 框选模式 ============
  var pickDepth = 0;
  var pickStack = [];
  var pickCurrentTarget = null;
  var pickDocuments = [];

  function collectSameOriginDocuments(doc, result) {
    result.push(doc);
    var frames = doc.querySelectorAll('iframe, frame');
    for (var i = 0; i < frames.length; i++) {
      try {
        var child = frames[i].contentDocument;
        if (child && child.documentElement) collectSameOriginDocuments(child, result);
      } catch (_) { /* 跨域 iframe 无法访问 */ }
    }
    return result;
  }

  function getPickStack(cx, cy, doc) {
    doc = doc || document;
    var overlayHidden = false;
    var hintHidden = false;
    if (hoverOverlay) { hoverOverlay.style.setProperty('display', 'none', 'important'); overlayHidden = true; }
    if (pickHintBar) { pickHintBar.style.setProperty('display', 'none', 'important'); hintHidden = true; }

    var stack = doc.elementsFromPoint(cx, cy);

    if (overlayHidden && hoverOverlay) hoverOverlay.style.removeProperty('display');
    if (hintHidden && pickHintBar) pickHintBar.style.removeProperty('display');

    var filtered = [];
    for (var i = 0; i < stack.length; i++) {
      var el = stack[i];
      if (el.closest('#ac-panel') || el.classList.contains('ac-pick-hover') || el.closest('.ac-pick-hint-bar')) continue;
      filtered.push(el);
    }
    return filtered;
  }

  function stylePickOverlay(el) {
    var styles = {
      position: 'fixed', zIndex: String(HIGHLIGHT_Z), border: '2px solid #22c55e',
      borderRadius: '4px', background: 'rgba(34, 197, 94, 0.1)', pointerEvents: 'none',
      transition: 'none', boxShadow: '0 0 20px rgba(34, 197, 94, 0.2)',
      boxSizing: 'border-box', margin: '0', padding: '0', opacity: '1',
      visibility: 'visible', transform: 'none', overflow: 'visible'
    };
    Object.keys(styles).forEach(function (key) { el.style.setProperty(key, styles[key], 'important'); });
  }

  function highlightElement(target) {
    if (!target || target.closest('#ac-panel') || target.closest('.ac-pick-hint-bar')) {
      if (hoverOverlay) hoverOverlay.style.setProperty('display', 'none', 'important');
      pickCurrentTarget = null;
      return;
    }
    var targetDoc = target.ownerDocument;
    if (!hoverOverlay || hoverOverlay.ownerDocument !== targetDoc) {
      if (hoverOverlay) hoverOverlay.remove();
      hoverOverlay = targetDoc.createElement('div');
      hoverOverlay.className = 'ac-pick-hover';
      stylePickOverlay(hoverOverlay);
      (targetDoc.body || targetDoc.documentElement).appendChild(hoverOverlay);
    }
    var rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      hoverOverlay.style.setProperty('display', 'none', 'important');
      pickCurrentTarget = null;
      return;
    }
    pickCurrentTarget = target;
    hoverOverlay.style.setProperty('display', 'block', 'important');
    hoverOverlay.style.setProperty('left', (rect.left - 2) + 'px', 'important');
    hoverOverlay.style.setProperty('top', (rect.top - 2) + 'px', 'important');
    hoverOverlay.style.setProperty('width', (rect.width + 4) + 'px', 'important');
    hoverOverlay.style.setProperty('height', (rect.height + 4) + 'px', 'important');
    updatePickHintTarget(target);
  }

  function updatePickHintTarget(target) {
    if (!pickHintBar) return;
    var tag = target.tagName.toLowerCase();
    var text = getElementDisplayText(target);
    var info = '<' + tag + '>';
    if (text) info += ' ' + text;
    if (text.length > 20) info = '<' + tag + '> ' + text.substring(0, 20) + '...';
    pickHintBar.innerHTML = '<span class="ac-pick-hint-text">Click \u00B7 Scroll \u00B7 ESC &nbsp;\u00B7&nbsp; <b>' + info + '</b></span>';
  }

  function onPickHighlight(cx, cy, doc) {
    if (!isPickMode) return;
    pickStack = getPickStack(cx, cy, doc);
    pickDepth = 0;
    if (pickStack.length > 0) {
      highlightElement(pickStack[0]);
    } else {
      highlightElement(null);
    }
  }

  function onPickWheel(e) {
    if (!isPickMode || pickStack.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.deltaY < 0) {
      pickDepth = Math.min(pickDepth + 1, pickStack.length - 1);
    } else {
      pickDepth = Math.max(pickDepth - 1, 0);
    }
    highlightElement(pickStack[pickDepth]);
  }

  function pickGlobalMoveHandler(e) {
    if (!isPickMode) return;
    var doc = e.currentTarget && e.currentTarget.nodeType === 9 ? e.currentTarget : document;
    onPickHighlight(e.clientX, e.clientY, doc);
  }

  function enterPickMode() {
    if (isPickMode) return;
    isPickMode = true;
    pickDepth = 0;
    pickStack = [];
    pickCurrentTarget = null;

    // 创建悬停覆盖层
    hoverOverlay = document.createElement('div');
    hoverOverlay.className = 'ac-pick-hover';
    stylePickOverlay(hoverOverlay);
    hoverOverlay.style.display = 'none';
    (document.body || document.documentElement).appendChild(hoverOverlay);

    // 创建提示条（固定在视口底部，不遮挡顶部内容）
    pickHintBar = document.createElement('div');
    pickHintBar.className = 'ac-pick-hint-bar';
    pickHintBar.innerHTML = '<span class="ac-pick-hint-text">' + t('hintPickHintBar') + '</span>';
    (document.body || document.documentElement).appendChild(pickHintBar);

    // 禁用面板操作
    pickBtn.disabled = true;
    toggleBtn.disabled = true;
    schemeSelect.disabled = true;
    deleteSchemeBtn.disabled = true;

    // 顶层文档及所有当前可访问的同源 iframe。
    pickDocuments = collectSameOriginDocuments(document, []);
    pickDocuments.forEach(function (doc) {
      doc.addEventListener('mousemove', pickGlobalMoveHandler, true);
      doc.addEventListener('pointermove', pickGlobalMoveHandler, true);
      doc.addEventListener('wheel', onPickWheel, true);
      doc.addEventListener('click', onPickClick, true);
      doc.addEventListener('keydown', onPickKeyDown, true);
    });

    updateHint(t('hintPickMode'));
  }

  function exitPickMode() {
    if (!isPickMode) return;
    isPickMode = false;

    if (hoverOverlay) {
      hoverOverlay.remove();
      hoverOverlay = null;
    }
    if (pickHintBar) {
      pickHintBar.remove();
      pickHintBar = null;
    }

    // 恢复面板操作
    pickBtn.disabled = false;
    toggleBtn.disabled = false;
    schemeSelect.disabled = false;
    deleteSchemeBtn.disabled = false;

    pickDocuments.forEach(function (doc) {
      doc.removeEventListener('mousemove', pickGlobalMoveHandler, true);
      doc.removeEventListener('pointermove', pickGlobalMoveHandler, true);
      doc.removeEventListener('wheel', onPickWheel, true);
      doc.removeEventListener('click', onPickClick, true);
      doc.removeEventListener('keydown', onPickKeyDown, true);
    });
    pickDocuments = [];
  }

  function onPickClick(e) {
    if (!isPickMode) return;
    e.stopPropagation();
    e.preventDefault();

    var target = pickCurrentTarget;
    if (!target || target.closest('#ac-panel') || target.classList.contains('ac-pick-hover') || target.closest('.ac-pick-hint-bar')) {
      return;
    }

    var cssPath = getCssPath(target);
    var text = getElementDisplayText(target);
    var tagName = target.tagName.toLowerCase();
    var rect = target.getBoundingClientRect();

    var framePath = getFramePath(target.ownerDocument);
    if (framePath === null) {
      exitPickMode();
      updateHint('该目标位于无法访问的跨域 iframe 中');
      return;
    }

    exitPickMode();
    pendingPickData = { cssPath: cssPath, framePath: framePath, displayText: text, tagName: tagName, rect: rect };
    showSaveRow(text);
  }

  function onPickKeyDown(e) {
    if (!isPickMode) return;
    if (e.key === 'Escape') {
      exitPickMode();
      updateHint(t('hintPickCancel'));
    }
  }

  function getElementDisplayText(el) {
    var ariaLabel = (el.getAttribute('aria-label') || '').trim();
    if (ariaLabel) return ariaLabel;
    var title = (el.getAttribute('title') || '').trim();
    if (title) return title;
    var value = (el.getAttribute('value') || '').trim();
    if (value) return value;
    var directText = getDirectText(el);
    if (directText) return directText;
    var fullText = (el.textContent || '').trim();
    return fullText.substring(0, 60);
  }

  function getDirectText(el) {
    var text = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      var node = el.childNodes[i];
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent || '';
      }
    }
    return text.trim();
  }

  // ============ 创建面板 ============
  function createPanel() {
    panel = document.createElement('div');
    panel.id = 'ac-panel';
    panel.innerHTML = [
      '<div class="ac-title-bar">',
      '  <div class="ac-title-left">',
      '    <div class="ac-title-icon"></div>',
      '    <span class="ac-title-text">' + t('title') + '</span>',
      '    <span class="ac-status-tag ac-off" id="ac-status-tag">' + t('off') + '</span>',
      '  </div>',
      '  <div class="ac-title-actions">',
      '    <button class="ac-btn-theme" id="ac-btn-theme" title="' + t('themeLightTitle') + '" aria-label="' + t('themeLightTitle') + '">☀</button>',
      '    <button class="ac-btn-lang" id="ac-btn-lang" title="' + (LANG === 'zh' ? 'Switch to English' : '切换到中文') + '">' + t('langLabel') + '</button>',
      '    <button class="ac-btn-pin" id="ac-btn-pin" title="' + t('pinTitle') + '">\u2316</button>',
      '    <button class="ac-btn-collapse" id="ac-btn-collapse" title="' + t('collapseTitle') + '" aria-label="' + t('collapseTitle') + '">⌃</button>',
      '    <button class="ac-btn-close" id="ac-btn-close" title="' + t('closeTitle') + '" aria-label="' + t('closeTitle') + '">×</button>',
      '  </div>',
      '</div>',
      '<div class="ac-body">',
      // 开关 + 间隔
      '  <div class="ac-control-row">',
      '    <div class="ac-switch-wrap">',
      '      <span class="ac-switch-label">' + t('autoClick') + '</span>',
      '      <button class="ac-toggle" id="ac-toggle" aria-label="Toggle">',
      '        <span class="ac-toggle-knob"></span>',
      '      </button>',
      '    </div>',
      '    <div class="ac-interval-wrap">',
      '      <input type="number" class="ac-interval-input" id="ac-interval-h" value="0" min="0" max="99" />',
      '      <span class="ac-interval-unit">h</span>',
      '      <input type="number" class="ac-interval-input" id="ac-interval-m" value="3" min="0" max="59" />',
      '      <span class="ac-interval-unit">m</span>',
      '      <input type="number" class="ac-interval-input" id="ac-interval-s" value="0" min="0" max="59" />',
      '      <span class="ac-interval-unit">s</span>',
      '    </div>',
      '  </div>',
      // 随机时间
      '  <div class="ac-random-row" id="ac-random-row">',
      '    <span class="ac-random-label">' + t('random') + '</span>',
      '    <button class="ac-toggle ac-toggle-sm" id="ac-random-toggle" aria-label="Random toggle">',
      '      <span class="ac-toggle-knob"></span>',
      '    </button>',
      '    <div class="ac-random-range-wrap" id="ac-random-range-wrap" style="display:none">',
      '      <span class="ac-random-range-prefix">' + t('randomRangePrefix') + '</span>',
      '      <input type="number" class="ac-interval-input" id="ac-random-range" value="30" min="1" max="3600" step="1" />',
      '      <span class="ac-interval-unit">s</span>',
      '    </div>',
      '  </div>',
      // 分隔线
      '  <div class="ac-divider"></div>',
      // 方案管理
      '  <div class="ac-section-label">' + t('scheme') + '</div>',
      '  <div class="ac-scheme-row">',
      '    <select class="ac-scheme-select" id="ac-scheme-select">',
      '      <option value="">' + t('noScheme') + '</option>',
      '    </select>',
      '    <button class="ac-btn-delete" id="ac-btn-delete" title="' + t('deleteTitle') + '">\u2715</button>',
      '  </div>',
      // 框选按钮
      '  <div class="ac-pick-row">',
      '    <button class="ac-btn-pick" id="ac-btn-pick" title="' + t('pickTitle') + '">\u2795 ' + t('pickTarget') + '</button>',
      '  </div>',
      // 方案命名区（仅新增方案时显示）
      '  <div class="ac-save-row" id="ac-save-row" style="display:none">',
      '    <input type="text" class="ac-scheme-name-input" id="ac-scheme-name" placeholder="' + t('schemePlaceholder') + '" />',
      '    <button class="ac-btn-save" id="ac-btn-save" title="Save">' + t('saveBtn') + '</button>',
      '    <button class="ac-btn-cancel-save" id="ac-btn-cancel-save" title="Cancel">' + t('cancelBtn') + '</button>',
      '  </div>',
      // 分隔线
      '  <div class="ac-divider"></div>',
      // 状态
      '  <div class="ac-status-section">',
      '    <div class="ac-status-row">',
      '      <span class="ac-status-label"><span class="ac-status-dot" id="ac-dot"></span>' + t('next') + '</span>',
      '      <span class="ac-status-value ac-countdown" id="ac-countdown">--:--</span>',
      '    </div>',
      '    <div class="ac-status-row">',
      '      <span class="ac-status-label">' + t('clicks') + '</span>',
      '      <span class="ac-status-value" id="ac-count">0</span>',
      '    </div>',
      '    <div class="ac-status-row">',
      '      <span class="ac-status-label">' + t('uptime') + '</span>',
      '      <span class="ac-status-value" id="ac-duration">00:00:00</span>',
      '    </div>',
      '  </div>',
      '  <div class="ac-hint" id="ac-hint" aria-live="polite"></div>',
      '</div>'
    ].join('\n');

    document.documentElement.appendChild(panel);

    // 缓存引用
    toggleBtn = document.getElementById('ac-toggle');
    intervalHInput = document.getElementById('ac-interval-h');
    intervalMInput = document.getElementById('ac-interval-m');
    intervalSInput = document.getElementById('ac-interval-s');
    randomToggleBtn = document.getElementById('ac-random-toggle');
    randomRangeInput = document.getElementById('ac-random-range');
    randomRow = document.getElementById('ac-random-range-wrap');
    countdownEl = document.getElementById('ac-countdown');
    countEl = document.getElementById('ac-count');
    durationEl = document.getElementById('ac-duration');
    statusDot = document.getElementById('ac-dot');
    statusTag = document.getElementById('ac-status-tag');
    hintEl = document.getElementById('ac-hint');
    schemeSelect = document.getElementById('ac-scheme-select');
    pickBtn = document.getElementById('ac-btn-pick');
    deleteSchemeBtn = document.getElementById('ac-btn-delete');

    // 绑定事件
    toggleBtn.addEventListener('click', onToggle);
    intervalHInput.addEventListener('change', onIntervalChange);
    intervalMInput.addEventListener('change', onIntervalChange);
    intervalSInput.addEventListener('change', onIntervalChange);
    randomToggleBtn.addEventListener('click', onRandomToggle);
    randomRangeInput.addEventListener('change', onRandomRangeChange);
    document.getElementById('ac-btn-pin').addEventListener('click', onPin);
    document.getElementById('ac-btn-collapse').addEventListener('click', onCollapse);
    document.getElementById('ac-btn-close').addEventListener('click', onClose);
    document.getElementById('ac-btn-theme').addEventListener('click', onThemeToggle);
    document.getElementById('ac-btn-lang').addEventListener('click', onLangToggle);
    pickBtn.addEventListener('click', function () { enterPickMode(); });
    deleteSchemeBtn.addEventListener('click', onDeleteScheme);
    schemeSelect.addEventListener('change', onSchemeChange);

    // 方案保存区事件
    document.getElementById('ac-btn-save').addEventListener('click', onSavePending);
    document.getElementById('ac-btn-cancel-save').addEventListener('click', function () {
      hideSaveRow();
      updateHintForScheme();
    });
    document.getElementById('ac-scheme-name').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') onSavePending();
      if (e.key === 'Escape') { hideSaveRow(); updateHintForScheme(); }
    });

    // 初始化
    applyTheme();
    restorePosition();
    initDrag();
    updateSchemeSelect();
    updateHintForScheme();
    restoreTaskState();
  }

  // ============ 方案下拉更新 ============
  function updateSchemeSelect() {
    schemeSelect.innerHTML = '';
    if (schemes.length === 0) {
      var opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- No scheme --';
      schemeSelect.appendChild(opt);
      activeSchemeId = null;
    } else {
      schemes.forEach(function (s) {
        var opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.displayName + ' (' + s.tagName + ')';
        if (s.id === activeSchemeId) opt.selected = true;
        schemeSelect.appendChild(opt);
      });
      if (!activeSchemeId || !schemes.find(function (s) { return s.id === activeSchemeId; })) {
        activeSchemeId = schemes[0].id;
        schemeSelect.value = activeSchemeId;
      }
    }
  }

  function onSchemeChange() {
    activeSchemeId = schemeSelect.value || null;
    saveSchemes();
    updateHintForScheme();
  }

  function onDeleteScheme() {
    if (!activeSchemeId) return;
    var scheme = getActiveScheme();
    if (!scheme) return;
    var name = scheme.displayName;
    if (isActive) stopTask();
    deleteScheme(activeSchemeId);
    updateHint(t('hintSchemeDeleted', { name: name }));
  }

  function updateHintForScheme() {
    var scheme = getActiveScheme();
    if (scheme) {
      updateHint(t('hintCurrentScheme', { name: scheme.displayName }));
    } else {
      updateHint(t('hintNoSchemePick'));
    }
  }

  // ============ 随机时间 ============
  function onRandomToggle() {
    var isOn = randomToggleBtn.classList.toggle('ac-active');
    if (isOn) {
      randomRow.style.display = 'flex';
      randomRangeSec = parseInt(randomRangeInput.value, 10) || 30;
      randomToggleBtn.classList.add('ac-active');
    } else {
      randomRow.style.display = 'none';
      randomRangeSec = 0;
      randomToggleBtn.classList.remove('ac-active');
    }
  }

  function onRandomRangeChange() {
    var val = parseInt(randomRangeInput.value, 10);
    if (isNaN(val) || val < 1) val = 1;
    if (val > 3600) val = 3600;
    randomRangeInput.value = val;
    randomRangeSec = val;
  }

  // ============ 开关 ============
  function onToggle() {
    if (isActive) {
      stopTask();
    } else {
      startTask();
    }
  }

  function startTask() {
    if (!getActiveScheme()) {
      updateHint(t('hintPleasePick'));
      return;
    }

    isActive = true;
    clickCount = 0;
    totalActiveMs = 0;
    taskStartedAt = Date.now();
    activeStartTime = taskStartedAt;

    intervalSec = readIntervalSec();
    writeIntervalSec(intervalSec);
    nextIntervalSec = calcNextInterval();

    // 禁用输入并更新运行状态
    activateTaskUI();

    countdownSec = nextIntervalSec;
    nextClickAt = Date.now() + countdownSec * 1000;
    saveTaskState(true);
    updateCountdownDisplay();
    updateStats();

    countdownTimer = setInterval(tick, 1000);
    updateHint(t('hintRunning'));
  }

  function stopTask() {
    isActive = false;
    saveTaskState(false);
    nextClickAt = null;
    taskStartedAt = null;
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }

    if (activeStartTime) {
      totalActiveMs += Date.now() - activeStartTime;
      activeStartTime = null;
    }

    toggleBtn.classList.remove('ac-active');
    statusDot.classList.remove('ac-active');
    statusTag.textContent = t('off');
    statusTag.className = 'ac-status-tag ac-off';

    intervalHInput.disabled = false;
    intervalMInput.disabled = false;
    intervalSInput.disabled = false;
    randomToggleBtn.disabled = false;
    randomRangeInput.disabled = false;

    countdownEl.textContent = '--:--';
    updateStats();
    updateHintForScheme();
  }

  // ============ 定时器 ============
  function tick() {
    if (taskStartedAt) totalActiveMs = Date.now() - taskStartedAt;
    countdownSec = Math.max(0, Math.ceil((nextClickAt - Date.now()) / 1000));
    if (countdownSec <= 0) {
      // 先保存下一轮状态；目标 click() 可能立即触发整页刷新。
      nextIntervalSec = calcNextInterval();
      nextClickAt = Date.now() + nextIntervalSec * 1000;
      countdownSec = nextIntervalSec;
      clickCount++;
      saveTaskState(true);
      doAutoClick();
    }
    updateCountdownDisplay();
    updateStats();
  }

  function doAutoClick() {
    var btn = findTargetElement();
    if (btn) {
      btn.click();
      updateStats();
    } else {
      updateHint(t('hintTargetNotFound'));
    }
  }

  // ============ 间隔修改 ============
  function onIntervalChange() {
    var totalSec = readIntervalSec();
    if (totalSec < 1) totalSec = 1;
    writeIntervalSec(totalSec);
    intervalSec = totalSec;

    if (isActive) {
      // 重新计算倒计时
      nextIntervalSec = calcNextInterval();
      countdownSec = nextIntervalSec;
      nextClickAt = Date.now() + nextIntervalSec * 1000;
      saveTaskState(true);
      updateCountdownDisplay();
    }
  }

  // ============ 显示更新 ============
  function updateCountdownDisplay() {
    var h = Math.floor(countdownSec / 3600);
    var m = Math.floor((countdownSec % 3600) / 60);
    var s = countdownSec % 60;
    if (h > 0) {
      countdownEl.textContent = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    } else {
      countdownEl.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
  }

  function updateStats() {
    countEl.textContent = clickCount;
    durationEl.textContent = formatDuration(totalActiveMs);
  }

  function formatDuration(ms) {
    var totalSec = Math.floor(ms / 1000);
    var h = Math.floor(totalSec / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function updateHint(text) {
    if (hintEl) hintEl.textContent = text;
  }

  // ============ 固定位置 ============
  function onPin() {
    isPinned = !isPinned;
    var btn = document.getElementById('ac-btn-pin');
    if (isPinned) {
      panel.classList.add('ac-pinned');
      btn.classList.add('ac-pinned');
      btn.title = t('unpinTitle');
    } else {
      panel.classList.remove('ac-pinned');
      btn.classList.remove('ac-pinned');
      btn.title = t('pinTitle');
    }
  }

  function onClose() {
    setPanelVisible(false);
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'AC_DISABLE_TAB' }).catch(function () {});
    }
  }

  // ============ 折叠/展开 ============
  function onCollapse() {
    isCollapsed = !isCollapsed;
    var btn = document.getElementById('ac-btn-collapse');
    if (isCollapsed) {
      panel.classList.add('ac-collapsed');
      btn.textContent = '⌄';
      btn.title = t('expandTitle');
      btn.setAttribute('aria-label', t('expandTitle'));
    } else {
      panel.classList.remove('ac-collapsed');
      btn.textContent = '⌃';
      btn.title = t('collapseTitle');
      btn.setAttribute('aria-label', t('collapseTitle'));
    }
  }

  // ============ 昼夜模式 ============
  function applyTheme() {
    if (!panel) return;
    panel.classList.toggle('ac-light', THEME === 'light');
    var btn = document.getElementById('ac-btn-theme');
    if (!btn) return;
    var nextTitle = THEME === 'light' ? t('themeDarkTitle') : t('themeLightTitle');
    btn.textContent = THEME === 'light' ? '☾' : '☀';
    btn.title = nextTitle;
    btn.setAttribute('aria-label', nextTitle);
  }

  function onThemeToggle() {
    THEME = THEME === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(STORAGE_KEY_THEME, THEME); } catch (e) {}
    applyTheme();
  }

  // ============ 语言切换 ============
  function onLangToggle() {
    LANG = (LANG === 'zh') ? 'en' : 'zh';
    try { localStorage.setItem(STORAGE_KEY_LANG, LANG); } catch (e) {}
    updateAllText();
  }

  function updateAllText() {
    // 标题区
    document.querySelector('.ac-title-text').textContent = t('title');
    var tag = document.getElementById('ac-status-tag');
    tag.textContent = isActive ? t('on') : t('off');
    var themeBtn = document.getElementById('ac-btn-theme');
    if (themeBtn) {
      var themeTitle = THEME === 'light' ? t('themeDarkTitle') : t('themeLightTitle');
      themeBtn.title = themeTitle;
      themeBtn.setAttribute('aria-label', themeTitle);
    }
    var langBtn = document.getElementById('ac-btn-lang');
    langBtn.textContent = t('langLabel');
    langBtn.title = (LANG === 'zh') ? 'Switch to English' : '切换到中文';
    var pinBtn = document.getElementById('ac-btn-pin');
    pinBtn.title = isPinned ? t('unpinTitle') : t('pinTitle');
    var collapseBtn = document.getElementById('ac-btn-collapse');
    collapseBtn.title = isCollapsed ? t('expandTitle') : t('collapseTitle');
    collapseBtn.setAttribute('aria-label', collapseBtn.title);
    var closeBtn = document.getElementById('ac-btn-close');
    closeBtn.title = t('closeTitle');
    closeBtn.setAttribute('aria-label', t('closeTitle'));
    // 控制区
    document.querySelector('.ac-switch-label').textContent = t('autoClick');
    document.querySelector('.ac-random-label').textContent = t('random');
    document.querySelector('.ac-random-range-prefix').textContent = t('randomRangePrefix');
    // 方案区
    document.querySelector('.ac-section-label').textContent = t('scheme');
    var sel = schemeSelect;
    var firstOpt = sel.querySelector('option[value=""]');
    if (firstOpt) firstOpt.textContent = t('noScheme');
    document.getElementById('ac-btn-delete').title = t('deleteTitle');
    document.getElementById('ac-btn-pick').innerHTML = '\u2795 ' + t('pickTarget');
    document.getElementById('ac-btn-pick').title = t('pickTitle');
    // 保存行
    var nameInput = document.getElementById('ac-scheme-name');
    nameInput.placeholder = pendingPickData
      ? t('schemePlaceholderDefault').replace('{name}', pendingPickData.displayText || '')
      : t('schemePlaceholder');
    // 状态区
    var labels = panel.querySelectorAll('.ac-status-label');
    if (labels[0]) labels[0].innerHTML = '<span class="ac-status-dot" id="ac-dot"></span>' + t('next');
    if (labels[1]) labels[1].textContent = t('clicks');
    if (labels[2]) labels[2].textContent = t('uptime');
    // 提示条
    updateHintForScheme();
  }

  // ============ 拖拽 ============
  function initDrag() {
    var titleBar = panel.querySelector('.ac-title-bar');
    var dragging = false;
    var startX, startY, startLeft, startTop;

    function shouldIgnore(target) {
      return target.closest(
        '.ac-btn-pin, .ac-btn-theme, .ac-btn-collapse, .ac-btn-close, .ac-btn-lang, .ac-toggle, .ac-interval-input, ' +
        '.ac-scheme-select, .ac-btn-pick, .ac-btn-delete, ' +
        '.ac-scheme-name-input, .ac-random-range-wrap'
      );
    }

    function onMouseDown(e) {
      if (isPinned || shouldIgnore(e.target)) return;
      dragging = true;
      panel.classList.add('ac-dragging');
      var rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      panel.style.left = startLeft + 'px';
      panel.style.top = startTop + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      try { e.preventDefault(); } catch(_) {}
    }

    function onMouseMove(e) {
      if (!dragging) return;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      var newLeft = startLeft + dx;
      var newTop = startTop + dy;
      var pw = panel.offsetWidth;
      var ph = panel.offsetHeight;
      newLeft = Math.max(0, Math.min(window.innerWidth - pw, newLeft));
      newTop = Math.max(0, Math.min(window.innerHeight - ph, newTop));
      panel.style.left = newLeft + 'px';
      panel.style.top = newTop + 'px';
    }

    function onMouseUp() {
      if (!dragging) return;
      dragging = false;
      panel.classList.remove('ac-dragging');
      savePosition();
    }

    titleBar.addEventListener('mousedown', onMouseDown, { passive: false });
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    // 触摸支持
    titleBar.addEventListener('touchstart', function (e) {
      if (isPinned || shouldIgnore(e.target)) return;
      var touch = e.touches[0];
      dragging = true;
      panel.classList.add('ac-dragging');
      var rect = panel.getBoundingClientRect();
      startX = touch.clientX;
      startY = touch.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      panel.style.left = startLeft + 'px';
      panel.style.top = startTop + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    }, { passive: true });

    document.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      var touch = e.touches[0];
      var dx = touch.clientX - startX;
      var dy = touch.clientY - startY;
      var newLeft = startLeft + dx;
      var newTop = startTop + dy;
      var pw = panel.offsetWidth;
      var ph = panel.offsetHeight;
      newLeft = Math.max(0, Math.min(window.innerWidth - pw, newLeft));
      newTop = Math.max(0, Math.min(window.innerHeight - ph, newTop));
      panel.style.left = newLeft + 'px';
      panel.style.top = newTop + 'px';
    }, { passive: true });

    document.addEventListener('touchend', function () {
      if (!dragging) return;
      dragging = false;
      panel.classList.remove('ac-dragging');
      savePosition();
    });
  }

  // ============ 位置持久化 ============
  function savePosition() {
    try {
      var rect = panel.getBoundingClientRect();
      sessionStorage.setItem(STORAGE_KEY_POS, JSON.stringify({ left: rect.left, top: rect.top }));
    } catch (_) { /* ignore */ }
  }

  function restorePosition() {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEY_POS);
      if (raw) {
        var data = JSON.parse(raw);
        panel.style.left = data.left + 'px';
        panel.style.top = data.top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
      }
    } catch (_) { /* ignore */ }
  }

  function setPanelVisible(visible) {
    if (!panel) return false;
    if (!visible && isActive) stopTask();
    if (!visible && isPickMode) exitPickMode();
    panel.style.display = visible ? '' : 'none';
    return visible;
  }

  // 接收工具栏图标发来的显隐切换命令。
  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== 'AC_TOGGLE') return;
    var hidden = panel ? panel.style.display === 'none' : true;
    sendResponse({ visible: setPanelVisible(hidden) });
  });

  // ============ 初始化 ============
  async function init() {
    // 加载语言偏好
    try {
      var savedLang = localStorage.getItem(STORAGE_KEY_LANG);
      if (savedLang === 'en' || savedLang === 'zh') LANG = savedLang;
      var savedTheme = localStorage.getItem(STORAGE_KEY_THEME);
      if (savedTheme === 'light' || savedTheme === 'dark') THEME = savedTheme;
    } catch (e) {}
    await loadSchemes();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', createPanel);
    } else {
      createPanel();
    }
  }

  init();
})();
