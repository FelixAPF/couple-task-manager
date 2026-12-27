import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, Output, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import type { BlindBoxCollection, BlindBoxRarity } from '../../../model/blind-box.model';
import { HouseholdService } from '../../../service/household.service';
import { browseCast, builtIns, matchExisting, normalize, parseSeries, sameSeries, sampleCatalog, searchAnime } from './catalog';
import { ImportCardEditorComponent } from './import-card-editor.component';
import { ImportArtService, IMPORT_API, ImportThumbComponent } from './import-art.service';
import type { Arc, Batch, Candidate, Catalog, Draft, ImportCard, Series } from './import.models';
import { DraftStore, ImportPrefs } from './draft-store';
import { conflicts, defaultMapping, distribution, newCard, toPayload } from './import-plan';

type Stage = 'source' | 'arcs' | 'cast' | 'review' | 'history' | 'approve';
type Row = Candidate & { match: string; location: string; search: string };
const emptyCatalog = (): Catalog => ({arcs:[],characters:[]});

@Component({
  selector: 'app-import-studio',
  standalone:true,
  imports:[CommonModule, FormsModule, ImportCardEditorComponent, ImportThumbComponent],
  providers:[ImportArtService],
  templateUrl:'./import-studio.component.html',
  styleUrl:'./import-studio.component.css',
  changeDetection:ChangeDetectionStrategy.Eager
})
export class ImportStudioComponent implements OnDestroy {
  @Input({required:true}) collection!: BlindBoxCollection;
  @Input({required:true}) rarities!: BlindBoxRarity[];
  @Output() closed = new EventEmitter<number>();
  @ViewChild('dialog') dialog!: ElementRef<HTMLDialogElement>;
  @ViewChild('body') body!: ElementRef<HTMLElement>;
  private cd = inject(ChangeDetectorRef);
  private http = inject(HttpClient);
  private art = inject(ImportArtService);
  private household = inject(HouseholdService);
  private storage: DraftStore;
  private prefs: ImportPrefs = {series:[],last:{},ignored:{},processed:{},ranks:{}};
  private alive = true;
  private generation = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;
  series: Series[] = [...builtIns];
  found: Series[] = [];
  source?: Series;
  animeSearch = '';
  searching = false;
  initialized = false;
  busy = false;
  publishing = false;
  progress = 0;
  storageError = false;
  saveStatus = '';
  error = '';
  stage: Stage = 'source';
  readonly stages = ['Univers','Arcs','Personnages','Cartes','Validation'];
  readonly steps: Stage[] = ['source','arcs','cast','review','approve'];
  history: Batch[] = [];
  historyError = false;
  draft: Draft = {series:'', arcs:[], cards:[], batchId:crypto.randomUUID()};
  catalog = emptyCatalog();
  arcGroups: {name:string; arcs:Arc[]}[] = [];
  more = false;
  private page = 0;
  query = '';
  view = 'available';
  recommended = false;
  debutOnly = true;
  role = 'all';
  canon = '';
  hasCanon = false;
  blockedArcs = new Set<string>();

  applyCutoff() {
    const cutoff = this.catalog.arcs.findIndex(a => a.id === this.limit);
    (this.prefs.limits ??= {})[this.scope] = this.limit;
    void this.prefsChanged();
    this.blockedArcs = new Set(cutoff < 0 ? [] : this.catalog.arcs.slice(cutoff+1).map(a => a.id));
    this.draft.arcs = this.draft.arcs.filter(a => !this.blockedArcs.has(a));
    this.changed();
  }
  back() {
    switch (this.stage) {
      case 'approve': this.go('review'); break;
      case 'review': this.go(this.catalog.characters.length ? 'cast' : 'source'); break;
      case 'cast': this.go(this.catalog.arcs.length ? 'arcs' : 'source'); break;
      default: this.go('source');
    }
  }
  selectBulk() {
    this.bulk = this.bulk.size === this.cards.length ? new Set() : new Set(this.cards.map(c => c.sourceId));
  }
  limit = '';
  private rows: Row[] = [];
  private scopedRows: Row[] = [];
  visible: Row[] = [];
  arcCounts = new Map<string,number>();
  importedArcs = new Set<string>();
  pageSize = 36;
  selected = new Set<string>();
  bulk = new Set<string>();
  ranks: number[] = [];
  editing = -1;
  failures = new Set<string>();
  errors = new Map<string,string>();
  breakdown: ReturnType<typeof distribution> = [];
  get scope() { return this.collection.id + ':' + this.draft.series; }
  get cards() { return this.draft.cards; }
  get ignored() { return this.prefs.ignored[this.scope] ?? []; }
  get processed() { return this.prefs.processed[this.scope] ?? []; }
  get missing() { return this.cards.filter(c => !c.customImage && c.imageIndex === -1).length; }
  get canPublish() { return !this.errors.size && this.cards.length > 0 && !this.publishing && !this.historyError; }
  seriesName(id: string) { return this.series.find(s => s.id === id)?.name ?? id; }

  async ngOnInit() {
    const userId = this.household.getCurrentHousehold()?.currentUser?.id;
    this.storage = new DraftStore(userId ?? 0);
    const history = this.loadHistory();
    try {
      this.prefs = await this.storage.prefs() ?? this.prefs;
      this.series = [...builtIns, ...this.prefs.series];
      this.draft = await this.storage.draft(this.collection.id!) ?? this.draft;
    } catch { this.storageError = true; }
    if (this.alive) this.cd.markForCheck();
    await history;
    if (!this.alive) return;
    if (this.history.some(h => h.batchId === this.draft.batchId)) this.reset();
    this.source = this.series.find(s => s.id === (this.draft.series || this.prefs.last[this.collection.id!]))
      ?? sameSeries(this.collection.name,this.series);
    const defaults = defaultMapping(this.rarities);
    this.ranks = defaults.map((id,i) => {
      const stored = this.prefs.ranks[this.collection.id!]?.[i];
      return this.rarities.some(r => r.id === stored) ? stored : id;
    });
    this.selected = new Set(this.cards.map(c => c.sourceId));
    this.initialized = true;
    this.cd.markForCheck();
  }
  ngAfterViewInit() { this.dialog.nativeElement.showModal(); }
  ngOnDestroy() {
    this.alive = false;
    clearTimeout(this.saveTimer);
    if (this.initialized && this.cards.length) void this.persist();
    this.dialog?.nativeElement.close();
  }

  async loadHistory() {
    try {
      this.history = await firstValueFrom(this.http.get<Batch[]>(IMPORT_API+'/history/'+this.collection.id).pipe(timeout(15000)));
      this.historyError = false;
      if (this.catalog.characters.length) this.indexCatalog();
    } catch { this.historyError = true; }
    this.cd.markForCheck();
  }

  private async prefsChanged() {
    try { await this.storage.prefs(this.prefs); } catch { this.storageError = true; }
    if (this.alive) this.cd.markForCheck();
  }
  private async persist() {
    clearTimeout(this.saveTimer);
    try {
      await this.storage.draft(this.collection.id!,this.cards.length ? this.draft : null);
      this.saveStatus = this.cards.length ? 'Brouillon enregistré sur cet appareil' : '';
    } catch { this.storageError = true; }
    if (this.alive) this.cd.markForCheck();
  }

  changed() {
    this.errors = conflicts(this.cards,this.collection,this.rarities);
    this.breakdown = distribution(this.cards,this.collection,this.rarities);
    this.saveStatus = '';
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.persist(),350);
  }
  close() {
    if (this.publishing) return;
    if (this.storageError && this.cards.length && !confirm('Ce brouillon ne peut pas être enregistré. Quitter quand même ?')) return;
    this.closed.emit(0);
  }
  go(stage: Stage, editing = -1) {
    if (this.publishing) return;
    this.stage = stage;
    this.error = '';
    this.editing = editing;
    if (stage === 'review' || stage === 'approve') this.changed();
    if (stage === 'cast') { this.rankForArcs(); this.filter(); }
    this.body.nativeElement.scrollTop = 0;
  }
  reset() {
    this.draft = {series:'',arcs:[],cards:[],batchId:crypto.randomUUID()};
    this.failures.clear();
    this.bulk.clear();
    this.selected.clear();
    this.saveStatus = '';
    void this.persist();
  }
  discard() {
    if (confirm('Supprimer ce brouillon et ses réglages de cartes ?')) this.reset();
  }

  async search() {
    if (this.animeSearch.trim().length < 2 || this.searching) return;
    this.searching = true;
    this.found = [];
    this.error = '';
    try {
      this.found = await searchAnime(this.animeSearch.trim());
      if (!this.found.length) this.error = 'Aucun résultat. Essayez le titre original.';
    } catch { this.error = 'AniList ne répond pas. Réessayez ou chargez votre catalogue JSON.'; }
    finally { this.searching = false; this.cd.markForCheck(); }
  }

  async readCatalog(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    try {
      if (file.size > 6_000_000) throw new Error();
      const source = parseSeries(await file.text());
      if (this.series.some(s => s.id === source.id) && !confirm('Remplacer ce catalogue sur cet appareil ?')) return;
      await this.choose(source);
    } catch { this.error = 'Vérifiez le format du catalogue JSON (6 Mo maximum). Consultez le modèle.'; this.cd.markForCheck(); }
  }
  sample() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(sampleCatalog,null,2)],{type:'application/json'}));
    a.download = 'modele-anime.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href),1000);
  }

  async choose(source: Series) {
    if (this.busy) return;
    if (this.draft.series !== source.id) {
      if (this.cards.length && !confirm('Changer d’univers supprime le brouillon en cours. Continuer ?')) return;
      this.reset();
      this.draft.series = source.id;
      this.limit = '';
      this.debutOnly = true;
    }
    this.source = source;
    this.limit = this.prefs.limits?.[this.scope] ?? '';
    this.prefs.last[this.collection.id!] = source.id;
    if (!builtIns.some(s => s.id === source.id)) {
      this.prefs.series = [...this.prefs.series.filter(s => s.id !== source.id),source];
      this.series = [...builtIns,...this.prefs.series];
    }
    void this.prefsChanged();
    this.query = '';
    this.view = 'available';
    this.recommended = false; this.role = 'all'; this.canon = '';
    this.catalog = emptyCatalog();
    this.more = false;
    this.page = 0;
    this.busy = true;
    this.error = '';
    const generation = ++this.generation;
    try {
      const result = source.catalog ?? (source.id.startsWith('al-') ? await browseCast(source,1)
        : await firstValueFrom(this.http.get<Catalog>(IMPORT_API+'/catalog/'+source.id).pipe(timeout(90000))));
      if (!this.alive || generation !== this.generation) return;
      if (!result.characters.length) throw new Error();
      this.catalog = result;
      this.more = 'more' in result && !!result.more;
      this.page = 1;
      this.draft.arcs = this.draft.arcs.filter(id => result.arcs.some(arc => arc.id === id));
      this.hasCanon = result.characters.some(c => c.canon != null);
      this.applyCutoff();
      this.indexCatalog();
      this.go(result.arcs.length ? 'arcs' : 'cast');
    } catch { this.error = 'Catalogue indisponible ou vide. Réessayez dans un instant ou changez de source.'; }
    finally { this.busy = false; this.cd.markForCheck(); }
  }

  async moreCast() {
    if (!this.source || this.busy) return;
    this.busy = true;
    this.error = '';
    try {
      const next = await browseCast(this.source,this.page+1);
      const known = new Set(this.rows.map(r => r.id));
      this.catalog.characters.push(...next.characters.filter(c => !known.has(c.id)));
      this.page++;
      this.more = next.more;
      this.indexCatalog();
      this.pageSize = this.rows.length;
    } catch { this.error = 'Impossible de charger la suite.'; }
    finally { this.busy = false; this.cd.markForCheck(); }
  }

  private indexCatalog() {
    const byId = new Map(this.catalog.arcs.map(a => [a.id,a]));
    this.arcGroups = [...new Set(this.catalog.arcs.map(a => a.group))].map(name =>
      ({name,arcs:this.catalog.arcs.filter(a => a.group === name)}));
    const owned = new Set(this.collection.items?.map(i => i.id));
    const names = new Set(this.collection.items?.map(i => normalize(i.name)));
    const history = this.history.filter(h => h.series === this.draft.series).flatMap(h => h.items);
    this.importedArcs = new Set(history.map(item => item.arc));
    const linked = new Set(history.filter(i => owned.has(i.id)).map(i => i.sourceId));
    this.rows = this.catalog.characters.map(c => {
      return {...c, match:matchExisting(c,names,linked),
        location:byId.get(c.debutArcId || '')?.name ?? '',
        search:[c.name,...c.aliases].map(normalize).join(' ')};
    }).sort((a,b) => b.importance - a.importance || (a.episode ?? Infinity) - (b.episode ?? Infinity)
      || a.name.localeCompare(b.name));
    this.toggleDebut();
    this.rankForArcs();
    this.filter();
  }
  toggleDebut() {
    this.arcCounts.clear();
    for (const c of this.rows) {
      const ids = this.debutOnly ? (c.debutArcId ? [c.debutArcId] : []) : c.arcIds;
      for (const id of ids) this.arcCounts.set(id,(this.arcCounts.get(id) ?? 0)+1);
    }
  }
  toggleArc(arc: Arc) {
    const arcs = this.draft.arcs;
    this.draft.arcs = arcs.includes(arc.id) ? arcs.filter(id => id !== arc.id) : [...arcs,arc.id];
    this.changed();
  }
  toggleDone(id:string) {
    const list = this.processed;
    this.prefs.processed[this.scope] = list.includes(id) ? list.filter(v => v !== id) : [...list,id];
    void this.prefsChanged();
  }
  private rankForArcs() {
    const arcs = this.catalog.arcs.filter(a => this.draft.arcs.includes(a.id));
    if (!arcs.length) { this.scopedRows = this.rows; return; }
    this.scopedRows = this.rows.map(c => {
      if (!c.appearances) return c;
      const counts = arcs.map(a => c.appearances?.[a.id] ?? 0);
      const total = counts.reduce((sum,n) => sum+n,0);
      if (!total) return c;
      const prominence = Math.max(...arcs.map((a,i) => counts[i]/Math.max(1,a.end-a.start+1)));
      const importance = Math.max(c.importance, prominence >= .5 && total >= 3 ? 4 : total >= 3 ? 3 : 1);
      return {...c, importance, reason:total === 1 ? '1 épisode dans la sélection' : total+' épisodes dans la sélection'};
    }).sort((a,b) => b.importance - a.importance);
  }
  filter() {
    const query = normalize(this.query);
    const arcs = new Set(this.draft.arcs);
    const cutoff = this.catalog.arcs.findIndex(a => a.id === this.limit);
    const allowed = new Set(this.catalog.arcs.slice(0,cutoff+1).map(a => a.id));
    const ignored = new Set(this.ignored);
    this.visible = this.scopedRows.filter(c => {
      if (cutoff >= 0 && (!c.debutArcId || !allowed.has(c.debutArcId))) return false;
      if (arcs.size && (this.debutOnly ? !arcs.has(c.debutArcId || '') :
        !c.arcIds.some(id => arcs.has(id) && (cutoff < 0 || allowed.has(id))))) return false;
      if (this.view === 'ignored' ? !ignored.has(c.id) : ignored.has(c.id)) return false;
      if (this.view === 'available' && c.match || this.view === 'existing' && !c.match ||
        this.view === 'missing' && c.images.length || this.view === 'picked' && !this.selected.has(c.id)) return false;
      if (this.canon && c.canon !== (this.canon === 'yes')) return false;
      if (this.recommended && c.importance < 4) return false;
      if (this.role !== 'all' && this.role !== (c.importance >= 4 ? 'main' : c.importance >= 2 ? 'support' : 'minor')) return false;
      return !query || c.search.includes(query);
    });
    this.pageSize = 36;
  }
  ignore(id:string) {
    const old = this.ignored;
    this.prefs.ignored[this.scope] = old.includes(id) ? old.filter(v => v !== id) : [...old,id];
    void this.prefsChanged();
    this.filter();
  }
  private get nextNumber() {
    return 1+Math.max(0,...(this.collection.items ?? []).map(i => i.itemNumber), ...this.cards.map(i => i.itemNumber));
  }
  toggle(c: Row) {
    if (this.selected.has(c.id)) return this.remove(c.id);
    if (c.match && !confirm(c.name + ' semble déjà présent. Créer une variante sans modifier la carte existante ?')) return;
    if (this.cards.length >= 100) { this.error = 'Limite de 100 cartes par lot.'; return; }
    this.add(c);
    this.changed();
  }
  private add(c: Row) {
    const arc = this.catalog.arcs.find(a => this.draft.arcs.includes(a.id) && c.arcIds.includes(a.id));
    const draft = newCard(c,arc?.name ?? c.location,this.nextNumber,this.ranks,!!c.match);
    if (c.match && arc && arc.id !== c.debutArcId) draft.subtitle = arc.name;
    this.cards.push(draft);
    this.selected.add(c.id);
  }
  addVisible() {
    for (const c of this.visible) {
      if (this.cards.length >= 100) { this.error = 'Limite de 100 cartes par lot.'; break; }
      if (!c.match && !this.selected.has(c.id)) this.add(c);
    }
    this.changed();
  }
  remove(id: string) {
    this.draft.cards = this.cards.filter(c => c.sourceId !== id);
    this.failures.delete(id);
    this.selected.delete(id);
    this.bulk.delete(id);
    if (!this.cards.length && this.stage === 'review') this.go(this.rows.length ? 'cast' : 'source');
    if (this.view === 'picked') this.filter();
    this.error = '';
    this.changed();
  }
  toggleBulk(id: string) {
    if (this.bulk.has(id)) this.bulk.delete(id); else this.bulk.add(id);
  }
  setRank(value: string) {
    if (!value) return;
    for (const c of this.cards) if (this.bulk.has(c.sourceId)) c.rarityId = Number(value);
    this.bulk.clear();
    this.changed();
  }
  saveMapping() {
    this.prefs.ranks[this.collection.id!] = this.ranks;
    void this.prefsChanged();
  }
  renumber() {
    const first = 1 + Math.max(0,...(this.collection.items ?? []).map(i => i.itemNumber));
    this.cards.forEach((c,i) => c.itemNumber = first+i);
    this.changed();
  }
  move(index: number, shift: number) {
    const cards = this.cards, target = index+shift;
    if (!cards[target]) return;
    [cards[index].itemNumber,cards[target].itemNumber] = [cards[target].itemNumber,cards[index].itemNumber];
    [cards[index],cards[target]] = [cards[target],cards[index]];
    this.changed();
  }

  async publish() {
    if (this.stage !== 'approve' || !this.canPublish) return;
    this.publishing = true;
    this.error = '';
    this.progress = 0;
    this.failures.clear();
    let cursor = 0;
    const upload = async () => {
      while (this.alive && cursor < this.cards.length) {
        const card = this.cards[cursor++];
        try { card.imageUrl = await this.art.upload(card); }
        catch { this.failures.add(card.sourceId); }
        this.progress++;
        if (this.alive) this.cd.markForCheck();
      }
    };
    await Promise.all([upload(),upload(),upload()]);
    await this.persist();
    if (!this.alive) return;
    if (this.failures.size) {
      this.publishing = false;
      this.go('review');
      this.cd.markForCheck();
      this.error = 'Portraits indisponibles. Modifiez les cartes signalées ou réessayez. Aucune carte publiée.';
      return;
    }
    try {
      const result = await firstValueFrom(this.http.post<{count:number}>(IMPORT_API+'/batch',{
        batchId:this.draft.batchId,collectionId:this.collection.id,series:this.draft.series,
        items:this.cards.map(toPayload)
      }).pipe(timeout(45000)));
      clearTimeout(this.saveTimer);
      this.draft.cards = [];
      await this.persist();
      this.closed.emit(result.count);
    } catch (e:any) {
      this.publishing = false;
      this.cd.markForCheck();
      this.error = e?.error?.message || 'Publication non confirmée. Réessayez le même lot ou vérifiez l’historique.';
    }
  }
}
