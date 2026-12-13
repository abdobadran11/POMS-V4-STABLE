import { getMemoryAuthToken, getServerBaseUrl, resolveApiUrl } from './api';
export interface AppActivitySummary { day: string; timezone: string; activeSeconds: number; idleSeconds: number; observed: boolean; state: 'active' | 'idle' | 'unknown' }
export function startAppActivity(onSummary: (activity: AppActivitySummary | null) => void, onUnauthorized: () => void) {
  const tab = Array.from(crypto.getRandomValues(new Uint8Array(16)), x=>x.toString(16).padStart(2,'0')).join('');
  let seq=0, interactedAt=0, continuous=false, busy=false, stopped=false, breakVersion=0;
  let controller: AbortController | null = null;
  const visible = () => document.visibilityState === 'visible' && document.hasFocus() && navigator.onLine;
  // A boolean only: never inspect key, text, target, coordinates, or event content.
  const interaction = (e: Event) => { if (e.isTrusted && visible()) interactedAt=Date.now(); };
  const send = async () => {
    if (busy || stopped) return;
    const token=getMemoryAuthToken(); if (!token) return;
    busy=true; const v=visible(), version=breakVersion, input=v && interactedAt>0 && Date.now()>=interactedAt && Date.now()-interactedAt<=20_000;
    const body={tab,seq:++seq,visible:v,interacted:input,continuous:continuous && v};
    interactedAt=0; controller=new AbortController();
    const timer=window.setTimeout(()=>controller?.abort(),8000);
    try {
      const r=await fetch(resolveApiUrl('/api/auth/heartbeat'),{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:controller.signal,cache:'no-store',credentials:getServerBaseUrl() ? 'include' : 'same-origin'});
      if (r.status===401 && !stopped && getMemoryAuthToken()===token) onUnauthorized();
      if (!r.ok) throw new Error('activity unavailable');
      const data=await r.json();
      continuous=v && visible() && version===breakVersion;
      if (!stopped) onSummary(data.activity);
    } catch { continuous=false; if (!stopped) onSummary(null); }
    finally { busy=false; window.clearTimeout(timer); controller=null; }
  };
  const interrupted = () => { continuous=false; interactedAt=0; breakVersion++; if (!visible()) onSummary(null); void send(); };
  for (const type of ['pointerdown','keydown','input','click']) document.addEventListener(type,interaction,{capture:true,passive:true});
  document.addEventListener('visibilitychange',interrupted);
  for (const type of ['blur','focus','offline','online','pagehide','pageshow']) window.addEventListener(type,interrupted);
  const timer=window.setInterval(()=>void send(),20_000); void send();
  return () => {
    stopped=true; controller?.abort(); window.clearInterval(timer);
    for (const type of ['pointerdown','keydown','input','click']) document.removeEventListener(type,interaction,true);
    document.removeEventListener('visibilitychange',interrupted);
    for (const type of ['blur','focus','offline','online','pagehide','pageshow']) window.removeEventListener(type,interrupted);
  };
}
