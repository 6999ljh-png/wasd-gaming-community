import type {Post} from '../contexts/HubContext';
import {PostStudio} from './CreatePostDialog';

export function PostEditor({initial,close}:{initial:Post;close:()=>void}){
  return <PostStudio initial={initial} close={close}/>;
}
