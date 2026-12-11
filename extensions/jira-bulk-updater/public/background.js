const extApi = typeof browser !== 'undefined' ? browser : chrome;

if (extApi.sidePanel?.setPanelBehavior) {
  extApi.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('sidePanel.setPanelBehavior error:', err));
} else if (extApi.sidebarAction?.toggle && extApi.action?.onClicked) {
  extApi.action.onClicked.addListener(() => {
    extApi.sidebarAction.toggle();
  });
}

const DPM_API_FILTER = { urls: ['https://api-dpm.viettelsoftware.com/*'] };
const DPM_SEARCH_FILTER = {
  urls: ['https://api-dpm.viettelsoftware.com/api/v1/vtit-workhub/issue-search/filter*']
};

let lastCapturedToken = '';

function registerBeforeSendHeaders(extraSpec) {
  extApi.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      const headers = details.requestHeaders;
      if (!Array.isArray(headers)) {
        return;
      }

      for (const h of headers) {
        if (!h?.name || !h.value) {
          continue;
        }
        if (h.name.toLowerCase() !== 'authorization') {
          continue;
        }
        const match = h.value.match(/^Bearer\s+(.+)$/i);
        if (!match?.[1]) {
          continue;
        }
        const token = match[1].trim();
        if (!token || token === lastCapturedToken) {
          return;
        }
        lastCapturedToken = token;
        if (extApi.storage?.session) {
          Promise.resolve(
            extApi.storage.session.set({ dpm_auth_session: { token, capturedAt: Date.now() } })
          ).catch(() => {});
        }
        return;
      }
    },
    DPM_API_FILTER,
    extraSpec
  );
}

if (extApi.webRequest?.onBeforeSendHeaders) {
  try {
    registerBeforeSendHeaders(['requestHeaders', 'extraHeaders']);
  } catch {
    try {
      registerBeforeSendHeaders(['requestHeaders']);
    } catch (err) {
      console.error('webRequest.onBeforeSendHeaders error:', err);
    }
  }
}

if (extApi.webRequest?.onBeforeRequest) {
  try {
    const decoder = new TextDecoder('utf-8');
    extApi.webRequest.onBeforeRequest.addListener(
      (details) => {
        if (details.method !== 'POST') {
          return;
        }
        const rawBytes = details.requestBody?.raw?.[0]?.bytes;
        if (!rawBytes) {
          return;
        }
        try {
          const text = decoder.decode(rawBytes);
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return;
          }
          if (typeof parsed.page === 'number' && parsed.page > 1) {
            return;
          }
          const normalized = { ...parsed, page: 1 };
          if (extApi.storage?.session) {
            Promise.resolve(
              extApi.storage.session.set({ dpm_last_filter: { payload: normalized, capturedAt: Date.now() } })
            ).catch(() => {});
          }
        } catch {
          // Ignore malformed/partial request payloads.
        }
      },
      DPM_SEARCH_FILTER,
      ['requestBody']
    );
  } catch (err) {
    console.error('webRequest.onBeforeRequest error:', err);
  }
}
