import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { HouseholdService } from '../../../service/household.service';
import { ImportStudioComponent } from './import-studio.component';
import { ImportArtService } from './import-art.service';
import { DraftStore } from './draft-store';
import { parseSeries, matchExisting, normalize, sampleCatalog, sameSeries, builtIns } from './catalog';
import { conflicts, defaultMapping, distribution, newCard, toPayload } from './import-plan';
import type { BlindBoxRarity } from '../../../model/blind-box.model';

const ranks = Array.from({length:9}, (_,i) => ({id:10+i,displayOrder:i,name:String(i),defaultDropRate:1} as BlindBoxRarity));
const mapping = defaultMapping(ranks);
const series = parseSeries(JSON.stringify(sampleCatalog));
const c = series.catalog!.characters[0];
const existing = {id:1,name:'Ma série',items:[{id:8,itemNumber:1,name:'Test',rarity:ranks[0]}],
  rateOverrides:[{rarity:ranks[0],customDropRate:3}]};

describe('Import studio', () => {
  it('detects the collection, localized names, aliases, reversed names and linked IDs', () => {
    expect(sameSeries('One Piece • Vol. 2', builtIns)?.id).toBe('one-piece');
    const candidate = {...c, name:'Éner du Ciel',aliases:['Enel','Eneru']};
    for(const name of ['ener du ciel','Ciel du Ener','ENEL','Eneru']) {
      expect(matchExisting(candidate,new Set([normalize(name)]),new Set())).toBeTruthy();
    }
    expect(matchExisting(candidate,new Set(),new Set([c.id]))).toBe('Importé');
  });

  it('can add a custom series without a code change and validates its arcs and keys', () => {
    expect(c.debutArcId).toBe('debut');
    expect(() => parseSeries(JSON.stringify({...sampleCatalog,arcs:[]}))).toThrow();
    expect(() => parseSeries(JSON.stringify({...sampleCatalog,characters:[c,c]}))).toThrow();
    const entry = {...c,debutArcId:null,arcIds:[],images:['file:///a','https://example.org/image.jpg']};
    const parsed = parseSeries(JSON.stringify({...sampleCatalog,characters:[entry]})).catalog!.characters[0];
    expect(parsed.arcIds).toEqual(['debut']);
    expect(parsed.images).toEqual(['https://example.org/image.jpg']);
  });

  it('reserves high tiers, supports short ladders and strips transient images on publish', () => {
    expect(mapping.at(-1)).toBe(16);
    expect(defaultMapping(ranks.slice(0,1))).toEqual([10,10,10,10,10]);
    const draft = newCard(c,'Début',2,mapping,true);
    expect(draft).toMatchObject({ zoom: 1, offsetX: 50, offsetY: 0 });
    expect(draft.variant).toBe(true);
    expect(toPayload({...draft,customImage:'local'})).not.toHaveProperty('customImage');
    expect(toPayload(draft)).not.toHaveProperty('images');
    const uploaded = { ...draft, imageUrl: 'portrait.webp', fit: true, offsetY: 50 };
    expect(toPayload(uploaded).crop).toBeNull();
    expect(toPayload({ ...uploaded, originalUploaded: true }).crop)
      .toEqual({ zoom: 1, offsetX: 50, offsetY: 50, fit: true });
    expect(conflicts([draft],existing,ranks).size).toBe(0);
    expect(conflicts([{...draft,itemNumber:1}],existing,ranks).size).toBe(1);
    expect(conflicts([draft,{...draft,sourceId:'other'}],existing,ranks).size).toBe(2);
    expect(conflicts([{...draft,rarityId:99}],existing,ranks).size).toBe(1);
  });

  it('uses the actual collection weights and does not multiply the chances with more copies', () => {
    const card = newCard(c,'Début',2,mapping,false);
    expect(distribution([card,{...card,itemNumber:3}],existing,ranks).map(r => r.odds)).toEqual([75,25]);
  });
});

it('recovers from an upload failure and a lost response using the original batch and approved crops', async () => {
  const collection = {...existing, items:[]};
  const prefs = vi.spyOn(DraftStore.prototype, 'prefs').mockResolvedValue(undefined);
  const drafts = vi.spyOn(DraftStore.prototype, 'draft').mockResolvedValue(undefined);
  vi.stubGlobal('indexedDB', {open: () => ({})});
  const upload = vi.fn().mockResolvedValueOnce('a.jpg').mockRejectedValueOnce(new Error('broken'))
    .mockResolvedValue('b.jpg');
  const post = vi.fn().mockReturnValueOnce(throwError(() => new Error('timeout'))).mockReturnValue(of({count:2}));
  const injector = Injector.create({providers:[
    {provide:HttpClient,useValue:{get:() => of([]),post}},
    {provide:ChangeDetectorRef,useValue:{markForCheck:vi.fn()}},
    {provide:HouseholdService,useValue:{getCurrentHousehold:() => ({currentUser:{id:1}})}},
    {provide:ImportArtService,useValue:{upload:(row:typeof c & {imageUrl:string}) => row.imageUrl || upload(row)}},
  ]});
  const studio = runInInjectionContext(injector,()=>new ImportStudioComponent());
  studio.collection = collection;
  studio.rarities = ranks;
  studio.body = {nativeElement:{scrollTop:0} as HTMLElement};
  try {
    await studio.ngOnInit();
    studio.draft.series = 'naruto';
    studio.draft.cards = [newCard(c,'Test',1,mapping,false),newCard({...c,id:'other'},'Test',2,mapping,false)];
    studio.go('approve');
    await studio.publish();
    expect(studio.failures.has('other')).toBe(true);
    expect(post).not.toHaveBeenCalled();
    studio.go('approve');
    await studio.publish();
    expect(studio.error).toContain('non confirmée');
    await studio.publish();
    expect(upload).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    expect(studio.cards).toHaveLength(0);
  } finally {
    studio.ngOnDestroy();
    injector.destroy();
    prefs.mockRestore();
    drafts.mockRestore();
    vi.unstubAllGlobals();
  }
});
