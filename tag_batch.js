"use strict";

// Page boundaries refer to search results, before copies are collapsed.
function resultTagScope(results,page,pageSize) {
  const rows=[],seen=new Set(),start=page*pageSize;
  function add(row) {
    if (seen.has(row.revision)) return;
    seen.add(row.revision);rows.push(row);
  }
  for (const row of results.slice(start,start+pageSize)) add(row);
  const pageIds=new Set(seen);
  for (const row of results) add(row);
  return {rows,pageIds,pages:Math.ceil(results.length/pageSize)};
}

function tagBatchUndo(beforeMap,changes) {
  const added=new Map();
  for (const [{revision},after] of changes) {
    const prior=new Set(beforeMap.get(revision)?.tags.map(normalize));
    const tags=new Set(after.tags.map(normalize).filter(tag=>!prior.has(tag)));
    if (tags.size) added.set(revision,tags);
  }
  // Once a teacher removes a tag, a later manual addition belongs to them.
  function prune(map) {
    for (const [id,tags] of added) {
      const current=new Set(map.get(id)?.tags.map(normalize));
      for (const tag of tags) if (!current.has(tag)) tags.delete(tag);
      if (!tags.size) added.delete(id);
    }
  }
  function undo(map) {
    let changed=0;
    for (const [id,batch] of added) {
      const mark=map.get(id);
      if (!mark) continue;
      const tags=mark.tags.filter(tag=>!batch.has(normalize(tag)));
      if (tags.length===mark.tags.length) continue;
      if (tags.length||mark.star||mark.reviewed?.length) map.set(id,{...mark,tags});
      else map.delete(id);
      changed++;
    }
    added.clear();
    return changed;
  }
  return {get size(){return added.size;},prune,undo};
}
