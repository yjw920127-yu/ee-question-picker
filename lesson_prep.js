"use strict";

// A saved list records a selection, not whether a class has seen the question.
// Only a complete revision excludes a result. Origin is a review hint only.
function makeListHistory() {
  let lists;
  const membership=new Map(),selected=new Set(),blocked=new Set(),origins=new Set();
  function update() {
    blocked.clear();origins.clear();
    for (const name of selected) {
      const items=lists.get(name);
      if (!items) {selected.delete(name);continue;}
      for (const item of items) {
        blocked.add(item.revision);
        if (item.origin) origins.add(item.origin);
      }
    }
  }
  function sync(next,edited=false) {
    if (next===lists&&!edited) return false;
    // A merge edits the same teacher collection even when it returns a new Map.
    if (next!==lists&&!edited) selected.clear();
    lists=next;
    membership.clear();
    for (const [name,items] of lists) {
      for (const {revision} of items) {
        if (!membership.has(revision)) membership.set(revision,[]);
        membership.get(revision).push(name);
      }
    }
    update();return true;
  }
  function select(name,on) {
    if (on&&lists.has(name)) selected.add(name);else selected.delete(name);
    update();
  }
  function clear() {selected.clear();update();}
  return {sync,select,clear,selected,
    names:row=>membership.get(row.revision)||[],
    excludes:row=>blocked.has(row.revision),
    changed:row=>!!row.origin&&origins.has(row.origin)&&!blocked.has(row.revision)};
}

// Replacements keep the same position. Search, paging, and reading an original
// do not edit the basket and therefore do not discard the undo history.
function makeReplacements(basket) {
  let target=null;
  const history=[];
  function cancel() {target=null;}
  function reset() {cancel();history.length=0;}
  function begin(row) {
    if (basket.get(row.revision)!==row) return false;
    target=row;return true;
  }
  function swap(before,after) {
    if (!before||basket.get(before.revision)!==before||basket.has(after.revision)) return false;
    const rows=[...basket.values()];
    rows[rows.indexOf(before)]=after;
    basket.clear();
    for (const row of rows) basket.set(row.revision,row);
    return true;
  }
  function replace(row) {
    if (!swap(target,row)) return false;
    history.push({before:target,after:row});
    cancel();return true;
  }
  function undo() {
    const last=history.at(-1);
    if (!last||target||!swap(last.after,last.before)) return false;
    history.pop();return true;
  }
  // A chapter can be replaced or an index unmounted while the basket is open.
  // An old browser row must never be put back after its worker has been dropped.
  function reconcile(rows) {
    if (!target&&!history.length) return;
    const present=new Set(rows);
    if (target&&(!present.has(target)||basket.get(target.revision)!==target)) cancel();
    if (history.some(h=>!present.has(h.before)||!present.has(h.after))) history.length=0;
  }
  return {begin,cancel,replace,undo,reset,reconcile,
    get target(){return target;},get last(){return history.at(-1);},
    get position(){return target?[...basket.values()].indexOf(target)+1:0;}};
}

// The browser can verify the JSON it generated, not whether the user kept the
// download. Keep the receipt separate from both the source index and the backup.
function makeBackupReceipt(store,display) {
  const key="manual-backup";
  let receipt=null,sequence=0,sessionOnly=false;
  async function signature(text) {
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
  }
  function show(changed) {display({time:receipt?.time||0,changed,sessionOnly});}
  async function restore() {
    try {
      const old=await store.get(key);
      if (old&&Number.isSafeInteger(old.time)&&old.time>0&&old.time<8640000000000000&&validId(old.digest)) receipt=old;
    } catch { /* The status is optional. It must not disable local marks. */ }
  }
  async function refresh(serialize) {
    const run=++sequence;
    if (!receipt) {show(null);return;}
    let changed=null;
    try {changed=receipt.digest!==await signature(serialize());} catch {}
    if (run===sequence) show(changed);
  }
  async function issued(text,serialize) {
    const time=Date.now();
    const digest=await signature(text);
    receipt={time,digest};
    try {await store.put(key,receipt);sessionOnly=false;} catch {sessionOnly=true;}
    await refresh(serialize);
  }
  return {restore,refresh,issued};
}
