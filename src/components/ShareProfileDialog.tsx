import { useEffect, useRef, useState } from 'react';
import QRCode from 'react-qr-code';
import { Download } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { profileUrl, standalone } from '../utils/runtime';
import { gameFor, gameTitle } from '../utils/games';
import { Copy, Sheet, Spinner } from './Surface';

async function picture(source:string) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = source;
  await image.decode();
  return image;
}

export function ShareProfileDialog() {
  const { user, close, l, language, byId, errorText } = useHub();
  const player = user && (byId.get(user.id) || user);
  const link = profileUrl(user?.id || '');
  const code = useRef<HTMLDivElement>(null);
  const [card,setCard] = useState('');
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    const svg = code.current?.querySelector('svg');
    if (!player || !svg) return;
    const profile = player;
    let active = true;
    const preset = profile.avatar?.match(/^wasd:([0-8])$/)?.[1];
    const qr = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    async function render() {
      const canvas = document.createElement('canvas');
      canvas.width = 1080; canvas.height = 660;
      const ctx = canvas.getContext('2d')!;
      const [cover, matrix, face] = await Promise.all([picture('/art/duo.webp'),picture(qr),
        preset ? picture('/art/players.webp') : profile.avatar ? picture(profile.avatar).catch(() => null) : null]);
      if (!active) return;
      ctx.fillStyle = '#17162a'; ctx.fillRect(0,0,1080,660);
      ctx.drawImage(cover,0,-18,1080,360);
      ctx.fillStyle = '#fff';
      ctx.font = 'italic 1000 62px sans-serif'; ctx.fillText('WASD',56,94);
      ctx.font = 'bold 22px sans-serif'; ctx.fillStyle = '#ddc9ff'; ctx.fillText('P L A Y E R   /   C A R D',60,137);
      ctx.save();
      ctx.beginPath(); ctx.arc(148,337,96,0,2*Math.PI); ctx.fillStyle = '#6b50c1'; ctx.fill(); ctx.clip();
      if (face && preset) {
        const n = +preset, w = face.width/3;
        ctx.drawImage(face,n%3*w,Math.floor(n/3)*w,w,w,52,241,192,192);
      } else if (face) {
        const w = Math.min(face.width,face.height);
        ctx.drawImage(face,(face.width-w)/2,(face.height-w)/2,w,w,52,241,192,192);
      } else {
        ctx.font = 'bold 80px sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText(Array.from(profile.name)[0],108,367);
      }
      ctx.restore();
      ctx.beginPath(); ctx.arc(148,337,96,0,2*Math.PI); ctx.strokeStyle = '#17162a'; ctx.lineWidth = 10; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 41px sans-serif'; ctx.fillText(profile.name,270,404,452);
      ctx.font = 'bold 32px sans-serif'; ctx.fillStyle = '#bb9dff';
      ctx.fillText('LV. ' + profile.level + '   /   ' + profile.experience.toLocaleString() + ' XP',60,500);
      ctx.fillStyle = '#dfdef4'; ctx.font = '28px sans-serif';
      const prefs = (profile.gamePreferences || []).map(key => {
        const g = gameFor(key); return g ? gameTitle(g,language) : key;
      });
      ctx.fillText(prefs.join('  ·  ') || 'WASD',60,555,650);
      ctx.font = '23px monospace'; ctx.fillStyle = '#b1accd'; ctx.fillText('ID ' + profile.id,60,610,670);
      ctx.fillStyle = 'white'; ctx.fillRect(770,370,252,252);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(matrix,789,389,214,214);
      setCard(canvas.toDataURL('image/png'));
    }
    void render().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  },[player,language]);
  return <Sheet title={l('分享玩家名片','Share player card','分享玩家名片')} onClose={close} className="share-sheet">
    <div hidden ref={code}><QRCode value={link} size={512} level="M"/></div>
    {failed ? <p role="alert" className="form-error">{errorText}</p> : !card ? <Spinner/> :
      <img className="card-image" src={card} alt={l('玩家名片','Player card','玩家名片')}/>}
    {standalone && <p>{l('链接和二维码仅在能访问本服务的设备上有效。','The link and QR code require access to this server.','連結和 QR 碼僅在能存取此服務的裝置上有效。')}</p>}
    <div className="form-actions">
      <Copy text={link} label={l('复制链接','Copy link','複製連結')}/>
      {card && <a className="btn solid" href={card} download="WASD.png"><Download size={16}/>{l('保存名片','Save card','儲存名片')}</a>}
    </div>
  </Sheet>;
}
