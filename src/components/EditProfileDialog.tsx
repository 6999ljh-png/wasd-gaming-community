import {contentProblem} from './ContentChecks';
import { useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useUser, type UserData } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { games, gameTitle } from '../utils/games';
import { GAME_ID_MAPPING } from '../utils/updateGamePreferences';
import { Sheet, Spinner, explicitAction, useMountedRef } from './Surface';
import { Portrait } from './ui/portrait';
import { ConfirmGoogle } from './GoogleSignIn';
import { ImagePicker } from './ImagePicker';

export function EditProfileDialog() {
  const active=useMountedRef();
  const { user, close, api, setCurrentUser, refresh, l, language, byId, notify, errorText } = useHub();
  const { t } = useLanguage();
  const {removeAccount}=useUser();
  const [closing,setClosing]=useState(false);
  const [approved,approve]=useState(false);
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const profile = user && (byId.get(user.id) || user);
  const [name,setName] = useState(profile?.name || '');
  const [bio,setBio] = useState(profile?.bio || '');
  const [avatar,setAvatar] = useState(profile?.avatar || '');
  const [prefs,setPrefs] = useState(profile?.gamePreferences || []);
  const [busy,setBusy] = useState(false);
  const [failure,setFailure] = useState<string|boolean>(false);
  if (!user) return null;
  const external=user.hasPassword===false;
  if(closing) return <Sheet title={l('注销 WASD 账号','Delete WASD account','刪除 WASD 帳號')} onClose={()=>{if(!busy)close();}}>
    <form className="stack" onKeyDown={explicitAction} onSubmit={async e=>{
      e.preventDefault();
      if(confirm!==user.name||busy||(external?!approved:!password)) return;
      setBusy(true);
      setFailure(false);
      try {await removeAccount(password);close();location.replace('/');}
      catch {approve(false);setFailure(true);}
      finally {setBusy(false);}
    }}>
      <p>{l('此操作会永久删除你的 WASD 资料、帖子、私信、活动和上传图片，无法恢复。','Your WASD profile, posts, messages, events and uploads will be permanently removed.','你的 WASD 資料、貼文、私訊、活動和上傳圖片將永久刪除。')}</p>
      <label>{l('输入昵称确认','Type your nickname to confirm','輸入暱稱確認')} · {user.name}
        <input className="field" required disabled={busy} autoComplete="off" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
      {external?<ConfirmGoogle action="delete" busy={busy} setBusy={setBusy} approved={approved} onChange={approve}/>:<label>{t('auth.password')}
        <input className="field" type="password" required disabled={busy} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>}
      {failure&&<p role="alert" className="form-error">{external?errorText:l('请检查密码和网络连接。','Check your password and connection.','請檢查密碼與網路連線。')}</p>}
      <div className="form-actions">
        <button type="button" className="btn soft" onClick={()=>{
          setPassword('');setConfirm('');approve(false);setFailure(false);setClosing(false);
        }} disabled={busy}>{l('取消','Cancel','取消')}</button>
        <button className="btn soft danger-text" disabled={busy||confirm!==user.name||(external?!approved:!password)}>{l('永久删除','Delete permanently','永久刪除')}</button>
      </div>
    </form>
  </Sheet>;
  function toggle(key:string) {
    setPrefs(keys => keys.includes(key) ? keys.filter(k => k !== key) : [...keys,key]);
  }
  async function update(e:FormEvent) {
    e.preventDefault();
    if (busy || !name.trim() || !user) return;
    setBusy(true); setFailure(false);
    try {
      const data = await api<{user:UserData}>('/users/' + user.id + '/profile',{
        name:name.trim(), avatar, bio:bio.trim(), gamePreferences:prefs,
      },'PUT');
      setCurrentUser(prev => prev?.id === user.id ? {...prev,...data.user} : prev);
      await refresh();
      if(active.current)close();
      notify(l('资料已保存','Profile saved','資料已儲存'));
    } catch(err) { setFailure(contentProblem(err,l)||errorText); }
    finally { setBusy(false); }
  }
  const presets = games.map(g => [GAME_ID_MAPPING[g.id],gameTitle(g,language)]);
  return <Sheet title={t('personal.editProfile')} onClose={() => { if (!busy) close(); }}>
    <form className="stack" onSubmit={update} onKeyDown={explicitAction}>
      <div className="profile-photo">
        <Portrait size={66} avatar={avatar} name={name}/>
        <ImagePicker avatar disabled={busy} limit={1} add={urls => setAvatar(urls[0])} setWorking={setBusy}/>
      </div>
      <div className="portraits">{Array.from({length:9},(_,i) =>
        <button type="button" key={i} aria-pressed={avatar === 'wasd:' + i} disabled={busy}
          onClick={() => setAvatar('wasd:' + i)} aria-label={l('头像','Avatar','頭像') + (i+1)}>
          <Portrait size={36} avatar={'wasd:' + i}/></button>)}</div>
      <label>{l('昵称','Display name','暱稱')}<input className="field" required disabled={busy} value={name} onChange={e => setName(e.target.value)} maxLength={24}/></label>
      <label>{l('个人简介','Bio','個人簡介')}<textarea className="field" rows={3} maxLength={240} disabled={busy} value={bio} onChange={e => setBio(e.target.value)}
        placeholder={l('常玩的角色、在线时间、组队风格…','Roles, hours and play style…','常玩的角色、上線時間、組隊風格…')}/></label>
      <div><div className="between"><strong>{l('游戏偏好','Favorite games','遊戲偏好')}</strong><small>{prefs.length}/5</small></div>
        <div className="preference-choices">{presets.map(([key,title]) =>
          <button key={key} type="button" disabled={busy || (prefs.length >= 5 && !prefs.includes(key))}
            aria-pressed={prefs.includes(key)} onClick={() => toggle(key)}>{title}</button>)}</div>
      </div>
      {failure && <p role="alert" className="form-error">{typeof failure==='string'?failure:errorText}</p>}
      <button className="btn solid" disabled={busy || !name.trim()}>{busy ? <Spinner/> : <Check size={16}/>}{l('保存修改','Save changes','儲存變更')}</button>
      <button className="text-link danger-text" type="button" disabled={busy} onClick={()=>{setFailure(false);setClosing(true);}}>
        {l('注销 WASD 账号','Delete WASD account','刪除 WASD 帳號')}
      </button>
    </form>
  </Sheet>;
}
