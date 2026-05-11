import React, { useState, useEffect, useRef } from 'react';
import { 
  onAuthStateChanged, 
  signInWithPopup, 
  signOut, 
  User as FirebaseUser 
} from 'firebase/auth';
import { 
  collection, 
  doc, 
  setDoc, 
  onSnapshot, 
  query, 
  where, 
  orderBy, 
  addDoc, 
  serverTimestamp, 
  updateDoc, 
  Timestamp,
  getDocs,
  limit
} from 'firebase/firestore';
import { 
  MessageSquare, 
  Settings, 
  LogOut, 
  Send, 
  Clock, 
  User as UserIcon,
  Search,
  Plus,
  Circle,
  CheckCircle2,
  Calendar,
  Bot,
  Loader2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { UserProfile, Chat, Message, AutoReplySchedule } from './types';
import { generateSmartResponse } from './services/gemini';

// --- Components ---

const StatusBadge = ({ status }: { status: UserProfile['status'] }) => {
  const colors = {
    online: 'bg-emerald-500',
    away: 'bg-amber-500',
    busy: 'bg-rose-500'
  };
  return (
    <div className={`w-3 h-3 rounded-full border-2 border-white ${colors[status]}`} />
  );
};

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchEmail, setSearchEmail] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [schedules, setSchedules] = useState<AutoReplySchedule[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (!u) {
        setProfile(null);
        setChats([]);
        setActiveChatId(null);
        setLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user) return;

    const userDoc = doc(db, 'users', user.uid);
    const unsubProfile = onSnapshot(userDoc, (docSnap) => {
      if (docSnap.exists()) {
        setProfile(docSnap.data() as UserProfile);
      } else {
        // Create initial profile
        const newProfile: UserProfile = {
          uid: user.uid,
          displayName: user.displayName || 'Anonymous',
          email: user.email || '',
          photoURL: user.photoURL || '',
          status: 'online',
          autoReplyEnabled: false,
          autoReplyTemplate: "I'm currently unavailable. I'll get back to you soon!",
          lastSeen: Timestamp.now()
        };
        setDoc(userDoc, newProfile).catch(e => handleFirestoreError(e, OperationType.WRITE, 'users'));
      }
      setLoading(false);
    });

    const chatsQuery = query(
      collection(db, 'chats'),
      where('participants', 'array-contains', user.uid),
      orderBy('lastMessageAt', 'desc')
    );
    const unsubChats = onSnapshot(chatsQuery, (snap) => {
      setChats(snap.docs.map(d => ({ id: d.id, ...d.data() } as Chat)));
    });

    const schedulesQuery = query(collection(db, 'users', user.uid, 'schedules'));
    const unsubSchedules = onSnapshot(schedulesQuery, (snap) => {
      setSchedules(snap.docs.map(d => ({ id: d.id, ...d.data() } as AutoReplySchedule)));
    });

    return () => {
      unsubProfile();
      unsubChats();
      unsubSchedules();
    };
  }, [user]);

  // Schedule Checker
  useEffect(() => {
    if (!user || !profile || schedules.length === 0) return;

    const checkSchedules = () => {
      const now = new Date();
      const currentDay = now.toLocaleDateString('en-US', { weekday: 'long' });
      const currentTime = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

      const activeSchedule = schedules.find(s => {
        if (!s.active) return false;
        if (!s.days.includes(currentDay)) return false;
        return currentTime >= s.startTime && currentTime <= s.endTime;
      });

      if (activeSchedule && profile.status === 'online') {
        updateStatus('away');
      } else if (!activeSchedule && profile.status === 'away') {
        // Only auto-revert if it was set by schedule (this is a simple heuristic)
        // updateStatus('online'); 
      }
    };

    const interval = setInterval(checkSchedules, 60000); // Check every minute
    checkSchedules();
    return () => clearInterval(interval);
  }, [user, profile, schedules]);

  useEffect(() => {
    if (!activeChatId) return;

    const msgsQuery = query(
      collection(db, 'chats', activeChatId, 'messages'),
      orderBy('createdAt', 'asc')
    );
    const unsubMsgs = onSnapshot(msgsQuery, (snap) => {
      setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() } as Message)));
    });

    return unsubMsgs;
  }, [activeChatId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Auto-reply logic
  useEffect(() => {
    if (!user || !profile || !profile.autoReplyEnabled) return;
    if (profile.status === 'online') return;

    // Listen for new messages in all chats where I am a participant
    const chatsQuery = query(
      collection(db, 'chats'),
      where('participants', 'array-contains', user.uid)
    );

    const unsubAutoReply = onSnapshot(chatsQuery, (snap) => {
      snap.docChanges().forEach(async (change) => {
        if (change.type === 'modified') {
          const chatData = change.doc.data() as Chat;
          // Check if the last message was NOT from me and NOT an auto-reply
          // This is a bit tricky with just the chat doc, usually we'd listen to messages.
          // For simplicity, let's just check the last message sender if we had it in the chat doc.
          // Better: listen to messages in all chats.
        }
      });
    });

    return unsubAutoReply;
  }, [user, profile]);

  const handleLogin = () => signInWithPopup(auth, googleProvider);
  const handleLogout = () => signOut(auth);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !activeChatId || !user) return;

    const text = newMessage;
    setNewMessage('');

    try {
      const msgData = {
        senderId: user.uid,
        text,
        createdAt: serverTimestamp(),
        isAutoReply: false
      };
      await addDoc(collection(db, 'chats', activeChatId, 'messages'), msgData);
      await updateDoc(doc(db, 'chats', activeChatId), {
        lastMessage: text,
        lastMessageAt: serverTimestamp()
      });

      // Check if recipient is away/busy and needs an auto-reply
      const chat = chats.find(c => c.id === activeChatId);
      const recipientId = chat?.participants.find(p => p !== user.uid);
      if (recipientId) {
        const recipientDoc = await getDocs(query(collection(db, 'users'), where('uid', '==', recipientId)));
        if (!recipientDoc.empty) {
          const recipientProfile = recipientDoc.docs[0].data() as UserProfile;
          if (recipientProfile.autoReplyEnabled && recipientProfile.status !== 'online') {
            // Trigger AI Smart Response
            const aiResponse = await generateSmartResponse(text, recipientProfile.autoReplyTemplate);
            await addDoc(collection(db, 'chats', activeChatId, 'messages'), {
              senderId: recipientId,
              text: aiResponse,
              createdAt: serverTimestamp(),
              isAutoReply: true
            });
            await updateDoc(doc(db, 'chats', activeChatId), {
              lastMessage: aiResponse,
              lastMessageAt: serverTimestamp()
            });
          }
        }
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, `chats/${activeChatId}/messages`);
    }
  };

  const startNewChat = async () => {
    if (!searchEmail.trim() || !user) return;
    setIsSearching(true);
    try {
      const q = query(collection(db, 'users'), where('email', '==', searchEmail.trim()), limit(1));
      const snap = await getDocs(q);
      if (snap.empty) {
        alert('User not found');
      } else {
        const targetUser = snap.docs[0].data() as UserProfile;
        if (targetUser.uid === user.uid) {
          alert("You can't chat with yourself");
        } else {
          // Check if chat already exists
          const existing = chats.find(c => c.participants.includes(targetUser.uid));
          if (existing) {
            setActiveChatId(existing.id);
          } else {
            const newChat = {
              participants: [user.uid, targetUser.uid],
              lastMessage: 'Started a new conversation',
              lastMessageAt: serverTimestamp(),
              unreadCount: { [user.uid]: 0, [targetUser.uid]: 0 }
            };
            const docRef = await addDoc(collection(db, 'chats'), newChat);
            setActiveChatId(docRef.id);
          }
        }
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'chats');
    } finally {
      setIsSearching(false);
      setSearchEmail('');
    }
  };

  const updateStatus = async (status: UserProfile['status']) => {
    if (!user) return;
    await updateDoc(doc(db, 'users', user.uid), { status });
  };

  const toggleAutoReply = async () => {
    if (!user || !profile) return;
    await updateDoc(doc(db, 'users', user.uid), { autoReplyEnabled: !profile.autoReplyEnabled });
  };

  const addSchedule = async () => {
    if (!user) return;
    const newSchedule: Omit<AutoReplySchedule, 'id'> = {
      startTime: '09:00',
      endTime: '17:00',
      days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      active: true
    };
    await addDoc(collection(db, 'users', user.uid, 'schedules'), newSchedule);
  };

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center bg-stone-100">
        <Loader2 className="w-8 h-8 animate-spin text-stone-400" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-stone-100 p-6">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-white rounded-3xl shadow-xl p-10 text-center border border-stone-200"
        >
          <div className="w-20 h-20 bg-emerald-500 rounded-2xl flex items-center justify-center mx-auto mb-8 shadow-lg shadow-emerald-200">
            <Bot className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-4xl font-bold text-stone-900 mb-4 tracking-tight">Auto Chat Companion</h1>
          <p className="text-stone-500 mb-10 leading-relaxed">
            Intelligent messaging with AI-driven smart responses and scheduling. Never leave a message unanswered.
          </p>
          <button 
            onClick={handleLogin}
            className="w-full py-4 bg-stone-900 text-white rounded-2xl font-semibold hover:bg-stone-800 transition-all flex items-center justify-center gap-3 shadow-lg shadow-stone-200"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="Google" />
            Sign in with Google
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="h-screen flex bg-stone-50 text-stone-900 font-sans overflow-hidden">
      {/* Sidebar */}
      <div className="w-80 border-r border-stone-200 flex flex-col bg-white">
        <div className="p-6 border-bottom border-stone-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative">
              <img src={profile?.photoURL} className="w-10 h-10 rounded-xl object-cover" alt="Profile" />
              <div className="absolute -bottom-1 -right-1">
                <StatusBadge status={profile?.status || 'online'} />
              </div>
            </div>
            <div>
              <h2 className="font-bold text-sm truncate w-32">{profile?.displayName}</h2>
              <select 
                value={profile?.status} 
                onChange={(e) => updateStatus(e.target.value as any)}
                className="text-xs text-stone-500 bg-transparent outline-none cursor-pointer hover:text-stone-900 transition-colors"
              >
                <option value="online">Online</option>
                <option value="away">Away</option>
                <option value="busy">Busy</option>
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <button 
              onClick={() => setIsSettingsOpen(true)}
              className="p-2 hover:bg-stone-100 rounded-lg transition-colors text-stone-400 hover:text-stone-900"
            >
              <Settings className="w-5 h-5" />
            </button>
            <button 
              onClick={handleLogout}
              className="p-2 hover:bg-rose-50 rounded-lg transition-colors text-stone-400 hover:text-rose-600"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-6 py-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
            <input 
              type="text" 
              placeholder="Search by email..." 
              value={searchEmail}
              onChange={(e) => setSearchEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && startNewChat()}
              className="w-full pl-10 pr-4 py-2 bg-stone-100 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all"
            />
            {isSearching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-stone-400" />}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 space-y-1">
          <div className="px-3 py-2 text-[10px] font-bold text-stone-400 uppercase tracking-widest">Messages</div>
          {chats.map(chat => {
            const otherParticipantId = chat.participants.find(p => p !== user.uid);
            // In a real app, we'd fetch the other user's profile. For now, we'll just show the ID or placeholder.
            return (
              <button
                key={chat.id}
                onClick={() => setActiveChatId(chat.id)}
                className={`w-full p-3 rounded-2xl flex items-center gap-3 transition-all ${activeChatId === chat.id ? 'bg-stone-900 text-white shadow-lg shadow-stone-200' : 'hover:bg-stone-100 text-stone-600'}`}
              >
                <div className="w-12 h-12 bg-stone-200 rounded-xl flex items-center justify-center flex-shrink-0">
                  <UserIcon className="w-6 h-6" />
                </div>
                <div className="flex-1 text-left min-w-0">
                  <div className="flex justify-between items-baseline">
                    <h3 className="font-semibold text-sm truncate">Chat with {otherParticipantId?.slice(0, 6)}...</h3>
                    <span className={`text-[10px] ${activeChatId === chat.id ? 'text-stone-400' : 'text-stone-400'}`}>
                      {chat.lastMessageAt?.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className={`text-xs truncate ${activeChatId === chat.id ? 'text-stone-300' : 'text-stone-500'}`}>
                    {chat.lastMessage}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col bg-white">
        {activeChatId ? (
          <>
            <div className="p-6 border-b border-stone-100 flex items-center justify-between bg-white/80 backdrop-blur-md sticky top-0 z-10">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-stone-100 rounded-2xl flex items-center justify-center">
                  <UserIcon className="w-6 h-6 text-stone-400" />
                </div>
                <div>
                  <h2 className="font-bold text-lg">Active Conversation</h2>
                  <div className="flex items-center gap-2 text-xs text-stone-500">
                    <div className="w-2 h-2 rounded-full bg-emerald-500" />
                    Active now
                  </div>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-8 space-y-6 bg-stone-50/50">
              {messages.map((msg, i) => {
                const isMe = msg.senderId === user.uid;
                return (
                  <motion.div 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    key={msg.id} 
                    className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}
                  >
                    <div className={`max-w-[70%] ${isMe ? 'items-end' : 'items-start'} flex flex-col gap-1`}>
                      <div className={`px-5 py-3 rounded-3xl text-sm shadow-sm ${
                        isMe 
                          ? 'bg-stone-900 text-white rounded-tr-none' 
                          : 'bg-white text-stone-900 border border-stone-100 rounded-tl-none'
                      }`}>
                        {msg.text}
                        {msg.isAutoReply && (
                          <div className="mt-2 pt-2 border-t border-white/10 flex items-center gap-1.5 text-[10px] opacity-70 font-medium uppercase tracking-wider">
                            <Bot className="w-3 h-3" />
                            Smart Auto-Reply
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] text-stone-400 px-2">
                        {msg.createdAt?.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </motion.div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <div className="p-6 bg-white border-t border-stone-100">
              <form onSubmit={sendMessage} className="flex gap-4">
                <input 
                  type="text" 
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 px-6 py-4 bg-stone-100 rounded-2xl outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all text-sm"
                />
                <button 
                  type="submit"
                  className="p-4 bg-stone-900 text-white rounded-2xl hover:bg-stone-800 transition-all shadow-lg shadow-stone-200 disabled:opacity-50"
                  disabled={!newMessage.trim()}
                >
                  <Send className="w-5 h-5" />
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-10 bg-stone-50/30">
            <div className="w-24 h-24 bg-white rounded-3xl shadow-xl flex items-center justify-center mb-8 border border-stone-100">
              <MessageSquare className="w-10 h-10 text-stone-300" />
            </div>
            <h2 className="text-2xl font-bold text-stone-900 mb-2">Select a conversation</h2>
            <p className="text-stone-500 max-w-xs">
              Choose a chat from the sidebar or search for a user to start a new intelligent conversation.
            </p>
          </div>
        )}
      </div>

      {/* Settings Modal */}
      <AnimatePresence>
        {isSettingsOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsSettingsOpen(false)}
              className="absolute inset-0 bg-stone-900/40 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden border border-stone-200"
            >
              <div className="p-8 border-b border-stone-100 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-emerald-100 rounded-xl">
                    <Settings className="w-6 h-6 text-emerald-600" />
                  </div>
                  <h2 className="text-2xl font-bold">Smart Companion Settings</h2>
                </div>
                <button 
                  onClick={() => setIsSettingsOpen(false)}
                  className="p-2 hover:bg-stone-100 rounded-lg transition-colors"
                >
                  <Plus className="w-6 h-6 rotate-45 text-stone-400" />
                </button>
              </div>

              <div className="p-8 space-y-10 overflow-y-auto max-h-[70vh]">
                {/* Auto Reply Toggle */}
                <section>
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="font-bold text-lg">AI Auto-Reply</h3>
                      <p className="text-sm text-stone-500">Enable Gemini-powered smart responses when you're away.</p>
                    </div>
                    <button 
                      onClick={toggleAutoReply}
                      className={`w-14 h-8 rounded-full transition-all relative ${profile?.autoReplyEnabled ? 'bg-emerald-500' : 'bg-stone-200'}`}
                    >
                      <div className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-sm transition-all ${profile?.autoReplyEnabled ? 'left-7' : 'left-1'}`} />
                    </button>
                  </div>

                  {profile?.autoReplyEnabled && (
                    <motion.div 
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      className="space-y-4"
                    >
                      <label className="block text-sm font-semibold text-stone-700">Response Template</label>
                      <textarea 
                        value={profile.autoReplyTemplate}
                        onChange={(e) => updateDoc(doc(db, 'users', user.uid), { autoReplyTemplate: e.target.value })}
                        className="w-full p-4 bg-stone-50 border border-stone-200 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-emerald-500/20 h-32 resize-none"
                        placeholder="e.g. I'm currently in a meeting, but I'll check my messages soon."
                      />
                      <p className="text-[10px] text-stone-400 uppercase tracking-wider font-bold">
                        AI will adapt this template to be context-aware for each message.
                      </p>
                    </motion.div>
                  )}
                </section>

                {/* Scheduling */}
                <section>
                  <div className="flex items-center gap-2 mb-6">
                    <Calendar className="w-5 h-5 text-stone-400" />
                    <h3 className="font-bold text-lg">Active Schedules</h3>
                  </div>
                  
                  <div className="space-y-4">
                    {schedules.length === 0 ? (
                      <div className="p-8 border-2 border-dashed border-stone-200 rounded-3xl text-center">
                        <Clock className="w-8 h-8 text-stone-300 mx-auto mb-3" />
                        <p className="text-sm text-stone-500">No active schedules. Auto-reply will follow your status manually.</p>
                      </div>
                    ) : (
                      schedules.map(s => (
                        <div key={s.id} className="p-4 bg-stone-50 rounded-2xl flex items-center justify-between border border-stone-100">
                          <div className="flex items-center gap-4">
                            <div className="p-2 bg-white rounded-lg shadow-sm">
                              <Clock className="w-4 h-4 text-stone-600" />
                            </div>
                            <div>
                              <div className="font-semibold text-sm">{s.startTime} - {s.endTime}</div>
                              <div className="text-xs text-stone-500">{s.days.join(', ')}</div>
                            </div>
                          </div>
                          <CheckCircle2 className={`w-5 h-5 ${s.active ? 'text-emerald-500' : 'text-stone-300'}`} />
                        </div>
                      ))
                    )}
                    <button 
                      onClick={addSchedule}
                      className="w-full py-3 border-2 border-dashed border-stone-200 rounded-2xl text-stone-400 hover:text-stone-900 hover:border-stone-900 transition-all text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <Plus className="w-4 h-4" /> Add Schedule
                    </button>
                  </div>
                </section>
              </div>

              <div className="p-8 bg-stone-50 border-t border-stone-100 flex justify-end">
                <button 
                  onClick={() => setIsSettingsOpen(false)}
                  className="px-8 py-3 bg-stone-900 text-white rounded-xl font-semibold hover:bg-stone-800 transition-all"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
