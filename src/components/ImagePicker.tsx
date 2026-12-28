import {useState} from 'react';
import {ImagePlus} from 'lucide-react';
import {useHub} from '../contexts/HubContext';

const accepted = ['image/jpeg','image/png','image/webp','image/gif'];
const maxSize = 5 * 1024 * 1024;
function imageData(file:File) {
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ImagePicker({ avatar = false, limit, add, setWorking, disabled }: {
  avatar?:boolean; limit:number; add:(images:string[]) => void; setWorking:(state:boolean) => void; disabled:boolean;
}) {
  const { l, api } = useHub();
  const [failure,setFailure] = useState('');
  async function change(files:File[]) {
    if (!files.length) return;
    if (files.length > limit || files.some(f => !accepted.includes(f.type) || f.size > maxSize || f.size === 0)) {
      return setFailure(l('请检查图片数量和格式，每张不超过 5 MB。','Check image count and type. Maximum 5 MB each.','請檢查圖片數量和格式，每張不超過 5 MB。'));
    }
    setWorking(true); setFailure('');
    try {
      const saved = [];
      for (const file of files) {
        const { url } = await api<{url:string}>(avatar ? '/upload/avatar' : '/upload/post-image',{image:await imageData(file)});
        saved.push(url);
      }
      add(saved);
    } catch {
      setFailure(l('图片上传失败，请更换图片或重试。','Upload failed. Try another image.','圖片上傳失敗，請更換圖片或重試。'));
    } finally { setWorking(false); }
  }
  return <>
    <label className="btn soft file-picker">
      <ImagePlus size={17}/>{avatar ? l('上传头像','Upload avatar','上傳頭像') : l('添加图片','Add images','加入圖片')}
      <input type="file" accept={accepted.join(',')} disabled={disabled || limit === 0} multiple={!avatar}
        onChange={e => { void change(Array.from(e.target.files || [])); e.target.value = ''; }}/>
    </label>
    {failure && <small role="alert" className="form-error">{failure}</small>}
  </>;
}
