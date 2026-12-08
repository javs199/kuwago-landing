import type { PublicationStore } from './types.js';
import type { PublicCatalog } from '../../../../../packages/contracts/src/models.js';
import { manifestKey, parseSnapshot } from './snapshot.js';
import { ApiFailure } from './errors.js';
import { readBarrier, sha256, type BarrierBinding, type PublicationHead } from './head.js';
import { activeDiscount } from '../../../../../packages/contracts/src/public.js';

export interface PublicSnapshotEnvironment { PUBLICATION?:PublicationStore; CATALOG_BARRIER?:BarrierBinding }

// Reads the published catalog exactly as the public API serves it: barrier head, hash-verified snapshot,
// head re-checked, and discounts evaluated for today's Costa Rica day.
export async function readPublicCatalog(env:PublicSnapshotEnvironment,now:Date=new Date()):Promise<{head:PublicationHead;catalog:PublicCatalog}>{
  if(!env.PUBLICATION)throw new ApiFailure(503,'catalog_unavailable');
  const head=await readBarrier(env.CATALOG_BARRIER);
  if(head.mode!=='ready'||head.generation===null)throw new ApiFailure(503,'catalog_unavailable');
  const value=await env.PUBLICATION.get(manifestKey);if(!value)throw new ApiFailure(503,'catalog_unavailable');
  const text=await value.text();const snapshot=parseSnapshot(text);
  if(snapshot.epoch!==head.epoch||snapshot.generation!==head.generation||await sha256(text)!==head.payloadHash)throw new ApiFailure(503,'catalog_unavailable');
  const verified=await readBarrier(env.CATALOG_BARRIER);
  if(JSON.stringify(verified)!==JSON.stringify(head))throw new ApiFailure(503,'catalog_unavailable');
  const catalog={...snapshot.catalog,services:snapshot.catalog.services.map(({discount,...service})=>{
    const active=activeDiscount(discount,now);return active?{...service,discount:active}:service;
  })} as PublicCatalog;
  return {head,catalog};
}
