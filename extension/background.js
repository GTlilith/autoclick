/* AutoClick 助手：仅在用户点击扩展图标后注入当前标签页。 */
var AC_ENABLED_KEY = 'ac_enabled_tabs';
var AC_STATE_PREFIX = 'ac_task_state_';

async function getEnabledTabs() {
  var data = await chrome.storage.session.get(AC_ENABLED_KEY);
  return data[AC_ENABLED_KEY] || {};
}

async function setTabEnabled(tabId, enabled) {
  var tabs = await getEnabledTabs();
  if (enabled) tabs[String(tabId)] = true;
  else delete tabs[String(tabId)];
  await chrome.storage.session.set({ [AC_ENABLED_KEY]: tabs });
}

async function injectAutoClick(tabId) {
  await chrome.scripting.insertCSS({ target: { tabId: tabId }, files: ['content.css'] });
  await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || !sender.tab || !sender.tab.id) return;
  var tabId = sender.tab.id;
  if (message.type === 'AC_SAVE_TASK_STATE') {
    chrome.storage.session.set({ [AC_STATE_PREFIX + tabId]: message.state || null }).then(function () { sendResponse({ ok: true }); });
    return true;
  }
  if (message.type === 'AC_GET_TASK_STATE') {
    chrome.storage.session.get(AC_STATE_PREFIX + tabId).then(function (data) {
      sendResponse({ state: data[AC_STATE_PREFIX + tabId] || null });
    });
    return true;
  }
  if (message.type === 'AC_DISABLE_TAB') {
    setTabEnabled(tabId, false).then(function () {
      return chrome.storage.session.remove(AC_STATE_PREFIX + tabId);
    }).then(function () { sendResponse({ ok: true }); });
    return true;
  }
});

chrome.action.onClicked.addListener(async function (tab) {
  if (!tab.id) return;

  var url = tab.url || '';
  var blocked = /^(edge|chrome|about|devtools|view-source|extension):/i.test(url) ||
    /^(https?:\/\/)?(microsoftedge\.microsoft\.com\/addons|chromewebstore\.google\.com)/i.test(url);

  if (blocked) {
    await setBadge(tab.id, '×', '#B91C1C', '此页面受浏览器保护，扩展无法注入或穿透');
    return;
  }

  try {
    var response = await chrome.tabs.sendMessage(tab.id, { type: 'AC_TOGGLE' });
    if (response && response.visible !== undefined) {
      await setTabEnabled(tab.id, response.visible);
      if (!response.visible) await chrome.storage.session.remove(AC_STATE_PREFIX + tab.id);
      await setBadge(tab.id, response.visible ? 'ON' : '', '#059669', response.visible ? 'AutoClick 已显示' : 'AutoClick 已隐藏');
      return;
    }
  } catch (_) {
    // 尚未注入，继续执行首次注入。
  }

  try {
    await injectAutoClick(tab.id);
    await setTabEnabled(tab.id, true);
    await setBadge(tab.id, 'ON', '#059669', 'AutoClick 已显示');
  } catch (error) {
    console.warn('AutoClick injection failed:', error);
    await setBadge(tab.id, '×', '#B91C1C', '此页面不允许扩展注入');
  }
});

chrome.tabs.onUpdated.addListener(async function (tabId, changeInfo) {
  if (changeInfo.status === 'loading') {
    chrome.action.setBadgeText({ tabId: tabId, text: '' }).catch(function () {});
  }
  if (changeInfo.status === 'complete') {
    try {
      var tabs = await getEnabledTabs();
      if (!tabs[String(tabId)]) return;
      await injectAutoClick(tabId);
      await setBadge(tabId, 'ON', '#059669', 'AutoClick 已显示');
    } catch (error) {
      // 跨域跳转后 activeTab 授权可能失效，此时等待用户再次主动启用。
      await setTabEnabled(tabId, false);
      await chrome.storage.session.remove(AC_STATE_PREFIX + tabId);
    }
  }
});

chrome.tabs.onRemoved.addListener(async function (tabId) {
  await setTabEnabled(tabId, false);
  await chrome.storage.session.remove(AC_STATE_PREFIX + tabId);
});

async function setBadge(tabId, text, color, title) {
  await chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: color });
  await chrome.action.setBadgeText({ tabId: tabId, text: text });
  await chrome.action.setTitle({ tabId: tabId, title: title });
}
