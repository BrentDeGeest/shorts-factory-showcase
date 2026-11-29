// Caption fonts. The bundled ones are open-licence (SIL OFL) look-alikes from Google's font collection; the real
// game fonts are commercial and not included. Owners can add their own font files; those ids start with "own-".
export type CaptionFont={id:string;label:string;family:string;own?:boolean};
export const builtInFonts:(CaptionFont&{file?:string})[]=[
  {id:'arial',label:'Arial (plain)',family:'Arial'},
  {id:'marcellus',label:'Marcellus · WoW style',family:'Marcellus',file:'Marcellus-Regular.ttf'},
  {id:'cinzel',label:'Cinzel · fantasy',family:'Cinzel',file:'Cinzel.ttf'},
  {id:'bowlby',label:'Bowlby One · GTA style',family:'Bowlby One',file:'BowlbyOne-Regular.ttf'},
  {id:'bangers',label:'Bangers · comic',family:'Bangers',file:'Bangers-Regular.ttf'},
  {id:'anton',label:'Anton · not a game',family:'Anton',file:'Anton-Regular.ttf'},
];
export const fontId=/^(?:[a-z]{2,20}|own-[0-9a-f]{16})$/;
// Suggestions when no font has been chosen for a game yet. Matching is on the game name, loosely.
// How wide a font runs compared with Arial, so a line of subtitles is cut to fit the screen in every font.
const widths:Record<string,number>={marcellus:1.05,cinzel:1.2,bowlby:1.35,bangers:.85,anton:.8};
export const fontWidth=(id?:string)=>widths[id??'']??1;
// The size used to decide how many characters fit on a line.
export const fitSize=(fontSize:number,font?:string)=>Math.round(fontSize*fontWidth(font));
export const defaultFontSize=76;
// Twitch categories that are not games (Just Chatting, IRL, music…). They share one font.
export const notAGame='Just Chatting';
export const isNotAGame=(game?:string)=>/^(just chatting|irl|music|talk shows|podcasts?|asmr|art|special events|pools|travel|sports|food|makers|science|software|fitness|not a game)\b/i.test((game??'').trim());
export function suggestedFont(game?:string){const g=(game??'').toLowerCase();if(isNotAGame(game))return 'anton';return /warcraft|wow\b/.test(g)?'marcellus':/grand theft auto|\bgta\b/.test(g)?'bowlby':/elden|souls|diablo|baldur|dragon|path of exile/.test(g)?'cinzel':undefined;}
