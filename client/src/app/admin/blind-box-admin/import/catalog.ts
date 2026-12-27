import type { Arc, Candidate, Catalog, Series } from './import.models';

export const builtIns: Series[] = [
  {id:'one-piece', name:'One Piece'}, {id:'naruto', name:'Naruto & Shippuden'}, {id:'bleach', name:'Bleach'}
];

export function normalize(text: string) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\d]/gu,'');
}

export function aliasesFor(c: Candidate): string[] {
  return [c.name, ...c.aliases].flatMap(name => [normalize(name), normalize(name.split(/\s+/).reverse().join(' '))]).filter(Boolean);
}

export function matchExisting(c: Candidate, names: Set<string>, linked: Set<string>) {
  if (linked.has(c.id)) return 'Importé';
  if (aliasesFor(c).some(alias => names.has(alias))) return 'Nom similaire';
  return '';
}

export function sameSeries(label: string, series: Series[]) {
  const name = normalize(label);
  return series.find(s => name && normalize(s.name) === name)
    ?? series.find(s => name.includes(normalize(s.id)) || name.includes(normalize(s.name)));
}

const strings = (list: unknown) => Array.isArray(list)
  ? list.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, 30) : [];
function required(text: unknown, max = 150): string {
  if (typeof text !== 'string' || !text.trim() || text.length > max) throw new Error('Nom ou identifiant invalide.');
  return text.trim();
}

// A deliberately small exchange format for series with no public API.
export function parseSeries(json: string): Series {
  const source = JSON.parse(json);
  const id = required(source.id, 40);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Identifiant attendu en minuscules, chiffres et tirets.');
  if (!Array.isArray(source.characters) || !source.characters.length || source.characters.length > 5000)
    throw new Error('Indiquez entre 1 et 5 000 personnages.');
  const arcIds = new Set<string>(), ids = new Set<string>();
  const arcs: Arc[] = (source.arcs ?? []).map((a: Arc) => {
    const key = required(a.id, 80);
    if (arcIds.has(key)) throw new Error('Identifiant d’arc répété.');
    arcIds.add(key);
    return {id:key, name:required(a.name), group:a.group ? required(a.group) : 'Arcs',
      start:Number(a.start) || 0, end:Number(a.end) || 0};
  });
  const characters: Candidate[] = source.characters.map((c: Candidate) => {
    const key = required(c.id, 100);
    if (ids.has(key)) throw new Error('Identifiant de personnage répété.');
    ids.add(key);
    const episode = Number(c.episode) || null;
    const membership = strings(c.arcIds);
    if (!membership.length && episode) membership.push(...arcs.filter(a => a.start <= episode && a.end >= episode).map(a => a.id));
    if (c.debutArcId && !membership.includes(c.debutArcId)) membership.unshift(c.debutArcId);
    if (membership.some(k => !arcIds.has(k))) throw new Error('Arc inconnu pour ' + c.name);
    const importance = Number(c.importance);
    return {id:key, canon:typeof c.canon === 'boolean' ? c.canon : null, name:required(c.name), aliases:strings(c.aliases), episode, arcIds:membership,
      debutArcId:c.debutArcId || membership[0] || null, images:strings(c.images).filter(url => url.startsWith('https://')),
      subtitle:String(c.subtitle ?? '').slice(0, 180), description:String(c.description ?? '').slice(0, 3000),
      importance:Number.isInteger(importance) && importance >= 1 && importance <= 5 ? importance : 2,
      reason:String(c.reason ?? 'Catalogue personnalisé')};
  });
  return {id:'custom-'+id, name:required(source.name), catalog:{arcs, characters}};
}

export const sampleCatalog = {
  id:'ma-serie',name:'Ma série',
  arcs:[{id:'debut',name:'Le départ',group:'Saison 1',start:1,end:12}],
  characters:[{id:'aiko',name:'Aiko',aliases:['Aïko'],images:[],episode:2,arcIds:['debut'],
    importance:4,subtitle:'La voyageuse',description:'Première apparition au village.'}]
};

// Interactive searches only. No bulk mirroring of AniList.
async function browse(query: string, variables: object) {
  const response = await fetch('https://graphql.anilist.co', {
    method:'POST', credentials:'omit', headers:{'Content-Type':'application/json'},
    signal:AbortSignal.timeout(16000), body:JSON.stringify({query,variables})
  });
  if (!response.ok) throw new Error('Recherche indisponible');
  const body = await response.json();
  if (!body.data || body.errors) throw new Error('Résultats indisponibles');
  return body.data;
}

export async function searchAnime(query: string): Promise<Series[]> {
  const result = await browse(`query ($query: String!) {
    Page(perPage:12) { media(search:$query,type:ANIME,isAdult:false) { id title { romaji } seasonYear } }
  }`, {query});
  return result.Page.media.map((m:{id:number,title:{romaji:string},seasonYear:number}) => ({
    id:'al-'+m.id,name:m.title.romaji+(m.seasonYear ? ' ('+m.seasonYear+')' : '')
  }));
}

export async function browseCast(series: Series, page: number): Promise<Catalog & {more:boolean}> {
  const result = await browse(`query ($id:Int!, $page:Int!) {
    Media(id:$id,type:ANIME,isAdult:false) {
      characters(page:$page,perPage:25,sort:[ROLE,RELEVANCE]) {
        pageInfo { hasNextPage }
        edges { role node { id name { full native alternative } image { large } } }
      }
    }
  }`, {id:Number(series.id.slice(3)),page});
  const cast = result.Media.characters;
  return {arcs:[], more:cast.pageInfo.hasNextPage, characters:cast.edges.map(
    ({role,node}:{role:string,node:{id:number,name:{full:string,native:string,alternative:string[]},image:{large:string}}}) => ({
      id:String(node.id), name:node.name.full, images:strings([node.image.large]),
      aliases:strings([node.name.native,...(node.name.alternative || [])]), episode:null,
      subtitle:series.name, description:'', arcIds:[], debutArcId:null,
      importance:role === 'MAIN' ? 5 : role === 'SUPPORTING' ? 3 : 1,
      reason:role === 'MAIN' ? 'Rôle principal' : role === 'SUPPORTING' ? 'Rôle secondaire' : 'Figuration'
    })
  )};
}
