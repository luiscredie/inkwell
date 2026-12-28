/**
 * LigaLorcana extension integration helpers (MV3 service worker / popup).
 * Requires "tabs" permission and https://www.ligalorcana.com.br/* host permission.
 *
 * Integrate with the CURRENT extension's existing Start handler:
 *   const tab = await openOrReuseLigaTab(chrome);
 *   await waitForTabComplete(chrome, tab.id);
 *   // Now run the existing collector on tab.id.
 *
 * This file does not replace the existing collector or its persistence logic.
 */
export const LIGA_HOME = "https://www.ligalorcana.com.br/?view=cards/search";
const IS_LIGA = /^https:\/\/(?:www\.)?ligalorcana\.com\.br(?:\/|\?|$)/i;

export async function openOrReuseLigaTab(browserApi, url = LIGA_HOME) {
  if (!browserApi?.tabs?.query || !browserApi?.tabs?.create || !browserApi?.tabs?.update) {
    throw new Error("Permissão/API chrome.tabs não disponível");
  }
  const tabs = await browserApi.tabs.query({});
  const existing = tabs.find(tab => IS_LIGA.test(tab.url || "") && Number.isInteger(tab.id));
  if (existing) {
    // Keep the user's current Liga page, without resetting collection progress.
    await browserApi.tabs.update(existing.id, {active:true});
    if (Number.isInteger(existing.windowId) && browserApi.windows?.update) {
      await browserApi.windows.update(existing.windowId, {focused:true});
    }
    return {...existing,reused:true};
  }
  const created = await browserApi.tabs.create({url,active:true});
  if (!Number.isInteger(created?.id)) throw new Error("Aba LigaLorcana não criada");
  return {...created,reused:false};
}

export async function waitForTabComplete(browserApi, tabId, timeoutMs = 45000) {
  if (!Number.isInteger(tabId)) throw new Error("ID de aba inválido");
  const current = await browserApi.tabs.get(tabId);
  if (current.status === "complete") return;
  return new Promise((resolve,reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      browserApi.tabs.onUpdated.removeListener(listener);
      browserApi.tabs.onRemoved.removeListener(removed);
    };
    const listener = (id, changeInfo) => {
      if(id === tabId && changeInfo.status === "complete") { cleanup(); resolve(); }
    };
    const removed = id => {
      if(id === tabId) { cleanup(); reject(new Error("Aba fechada durante carregamento")); }
    };
    const timeout = setTimeout(() => { cleanup(); reject(new Error("Tempo limite de carregamento da LigaLorcana")); }, timeoutMs);
    browserApi.tabs.onUpdated.addListener(listener);
    browserApi.tabs.onRemoved.addListener(removed);
    browserApi.tabs.get(tabId).then(t => {
      if (t.status === "complete") {cleanup();resolve();}
    }).catch(err=>{cleanup();reject(err);});
  });
}

/**
 * Report a collection's state only from actual evidence collected by the
 * extension's content script. A blank page is NOT proof of an empty edition.
 * @param {{documentReady:boolean, loading:boolean, siteError?:boolean,
 *   captcha?:boolean, cardCount?:number, emptyMessage?:boolean,
 *   emptyMessageVisible?:boolean}} observation
 * @returns {'has_cards'|'confirmed_empty'|'retry'|'unavailable'}
 */
export function classifyEdition(observation) {
  if (!observation?.documentReady || observation.loading || observation.siteError || observation.captcha) {
    return "retry";
  }
  if (Number.isInteger(observation.cardCount) && observation.cardCount > 0) {
    return "has_cards";
  }
  if (observation.emptyMessage === true && observation.emptyMessageVisible === true &&
      observation.cardCount === 0) {
    return "confirmed_empty";
  }
  return "unavailable";
}

/**
 * Do not mark as finished or replace persisted prices when a page is unavailable.
 * The calling collector must retry uncertain responses and persist per-edition progress.
 */
export function decideEditionAction(observations) {
  if (!Array.isArray(observations) || observations.length === 0) return "retry";
  const statuses = observations.map(classifyEdition);
  if(statuses.includes("has_cards")) return "collect";
  // Require two independent successful reads, spaced apart by caller.
  if(statuses.length >= 2 && statuses.every(s=>s==="confirmed_empty")) return "skip_empty";
  return "retry";
}
