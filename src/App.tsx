import { useState, useEffect } from 'react';
import { Navigation } from './components/Navigation';
import { HomePage } from './components/HomePage';
import { PersonalPage } from './components/PersonalPage';
import { LeaderboardPage } from './components/LeaderboardPage';
import { ForumPage } from './components/ForumPage';
import { FriendsPage } from './components/FriendsPage';
import { UserProfilePage } from './components/UserProfilePage';
import { FriendsSidebar } from './components/FriendsSidebar';
import { InstallPWA } from './components/InstallPWA';
import { ThemeProvider } from './contexts/ThemeContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { UserProvider } from './contexts/UserContext';
import { CommunityProvider } from './contexts/CommunityContext';
import { FriendChatDialog } from './components/FriendChatDialog';
import './styles/community.css';
import { registerServiceWorker, trackAppInstall } from './utils/registerServiceWorker';

export type TabType = 'home' | 'personal' | 'leaderboard' | 'forum' | 'friends' | 'bookmarks' | 'userProfile';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabType>('home');
  const [matchRequested, setMatchRequested] = useState(false);
  const [viewingUserId, setViewingUserId] = useState<string | null>(null);
  const [forumPostId, setForumPostId] = useState<string>();
  const [forumRefreshTrigger, setForumRefreshTrigger] = useState(0);

  const handleViewUserProfile = (userId: string) => {
    setViewingUserId(userId);
    setActiveTab('userProfile');
  };

  const handleBackFromProfile = () => {
    setViewingUserId(null);
    setActiveTab('home');
  };

  const handlePostCreated = () => {
    setForumPostId(undefined);
    setActiveTab('forum');
    setForumRefreshTrigger(prev => prev + 1);
  };

  const handleViewPost = (postId: string) => {
    setForumPostId(postId);
    setActiveTab('forum');
    setForumRefreshTrigger(prev => prev + 1);
  };

  useEffect(() => {
    registerServiceWorker();
    trackAppInstall();
  }, []);

  return (
    <ThemeProvider>
      <LanguageProvider>
        <UserProvider>
          <CommunityProvider>
            <div className="min-h-screen bg-slate-950 dark:bg-slate-950 light:bg-slate-50 transition-colors relative overflow-hidden">
              {/* Animated background gradients */}
              <div className="fixed inset-0 overflow-hidden pointer-events-none">
                <div className="absolute top-0 left-1/4 w-96 h-96 bg-purple-500/10 rounded-full blur-3xl animate-float" />
                <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-pink-500/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }} />
                <div className="absolute top-1/2 left-1/2 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '4s' }} />
              </div>

              <Navigation
                matchRequested={matchRequested}
                onMatchChange={setMatchRequested}
                activeTab={activeTab}
                onTabChange={tab => { setForumPostId(undefined); setActiveTab(tab); }}
                onPostCreated={handlePostCreated}
              />

              <main className="relative z-10">
                {/* Two column layout for home page */}
                {activeTab === 'home' && (
                  <div className="community-home">
                    <div className="community-main">
                      <HomePage onViewProfile={handleViewUserProfile} onViewPost={handleViewPost} />
                    </div>
                    <aside>
                      <FriendsSidebar onViewProfile={handleViewUserProfile} />
                    </aside>
                  </div>
                )}

                {activeTab !== 'home' && (
                  <div className="container mx-auto px-4 py-8 max-w-7xl">
                    {activeTab === 'personal' && <PersonalPage />}
                    {activeTab === 'leaderboard' && <LeaderboardPage onViewProfile={handleViewUserProfile} />}
                    {activeTab === 'forum' && <ForumPage postId={forumPostId} onViewProfile={handleViewUserProfile} key={forumRefreshTrigger} />}
                    {activeTab === 'friends' && <FriendsPage />}
                    {activeTab === 'userProfile' && viewingUserId && (
                      <UserProfilePage userId={viewingUserId} onBack={handleBackFromProfile} />
                    )}
                  </div>
                )}
              </main>

              <FriendChatDialog />

              {/* Install PWA */}
              <InstallPWA />
            </div>
          </CommunityProvider>
        </UserProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}