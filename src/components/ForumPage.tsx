import { DiscussionBoard } from './DiscussionBoard';

interface ForumPageProps {
  postId?: string;
  onViewProfile: (userId: string) => void;
}

export function ForumPage({ postId, onViewProfile }: ForumPageProps) {
  return <DiscussionBoard postId={postId} onViewProfile={onViewProfile} />;
}
