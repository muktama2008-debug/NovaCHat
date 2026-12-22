import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { LanguageCode } from '../shared/types.ts';
import { loadPref, savePref } from './storage.ts';

const en = {
  chats: 'Chats',
  updates: 'Updates',
  calls: 'Calls',
  settings: 'Settings',
  searchChats: 'Search chats…',
  all: 'All',
  unread: 'Unread',
  groups: 'Groups',
  starred: 'Starred',
  archived: 'Archived',
  pinned: 'Pinned',
  pinChat: 'Pin chat',
  unpinChat: 'Unpin chat',
  archiveChat: 'Archive',
  unarchiveChat: 'Unarchive',
  markUnread: 'Mark unread',
  markRead: 'Mark read',
  mute: 'Mute',
  unmute: 'Unmute',
  noConversations: 'No conversations yet',
  noConversationsDesc: 'Start an encrypted direct chat or create a group.',
  noArchived: 'No archived chats',
  newConversation: 'New conversation',
  selectConversation: 'Select a conversation',
  selectConversationDesc:
    'Pick a chat on the left or start a new encrypted message with direct calling and up to 2 GB file sending.',
  startConversation: 'Start a conversation',
  typing: 'Typing…',
  online: 'Online',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  connectionInterrupted: 'Connection interrupted. Messages will queue and sync on reconnect.',
  messagePlaceholder: 'Message…',
  editingMessage: 'Editing message',
  replyingTo: 'Replying to',
  sendFileUpTo2GB: 'Send file (up to 2 GB)',
  directP2P: 'Direct P2P',
  cloudStream: 'Cloud Stream',
  incomingFile: 'Incoming file',
  accept: 'Accept',
  decline: 'Decline',
  cancel: 'Cancel',
  download: 'Download',
  save: 'Save',
  delete: 'Delete',
  reply: 'Reply',
  copy: 'Copy',
  forward: 'Forward',
  edit: 'Edit',
  star: 'Star',
  unstar: 'Unstar',
  messageDeleted: 'Message deleted',
  voiceNote: 'Voice note',
  photo: 'Photo',
  video: 'Video',
  document: 'Document',
  encryptedChat: 'Encrypted conversation',
  audioCall: 'Audio call',
  videoCall: 'Video call',
  minimizeCall: 'Minimize',
  expandCall: 'Expand call',
  endCall: 'End call',
  incomingAudioCall: 'Incoming audio call',
  incomingVideoCall: 'Incoming video call',
  ongoingCall: 'Call in progress',
  language: 'Language',
  communicationEngine: 'Video & Chat Engine',
  builtInEngine: 'Built-in Real-Time (E2EE + WebRTC)',
  streamSdkEngine: 'Official Stream SDK',
  streamConfigured: 'Stream SDK connected using your server API keys.',
  streamNotConfigured:
    'Add STREAM_API_KEY and STREAM_API_SECRET in Settings → Secrets to activate official Stream Video, Audio, and Chat.',
  continueWithGoogle: 'Continue with Google',
  signInWithCode: 'Sign in with code',
  linkExistingDevice: 'Link existing device',
  sendVerificationCode: 'Send verification code',
  headline: 'Private messaging and calls, built to stay resilient.',
  subheadline:
    'End-to-end encrypted conversations, offline-first sync, up to 2 GB file transfers, and direct WebRTC or Stream calling.',
  swipeToReplyHint: 'Swipe right to reply',
  emojiPicker: 'Emoji',
  moreReactions: 'More reactions',
  backToOptions: 'Back',
  messageOptions: 'Message options',
  starMessage: 'Star message',
  unstarMessage: 'Unstar message',
  forwardMessage: 'Forward message',
  deleteMessage: 'Delete message',
  loadingPreview: 'Loading preview…',
  fileTooLarge: 'File exceeds the 2 GB maximum limit.',
  transferComplete: 'File transfer complete',
  transferCanceled: 'File transfer canceled',
  transferRejected: 'File transfer declined',
  streamModeLabel: 'Stream View',
  classicModeLabel: 'E2EE View',
  installAppShort: 'Get App',
  downloadAppsTitle: 'Download for Windows & Android',
  offlineCachedMode: 'Offline mode — cached data is active.',
  appAlreadyInstalled: 'NOVA Messenger is already installed on this device.',
  readyToInstall: 'Ready to install as an app',
  installWindowsSub: 'Opens in its own Windows desktop window with Start Menu & Taskbar icon.',
  installAndroidSub: 'Adds NOVA to your Android home screen like a native app.',
  installNow: 'Install App',
  windowsAppTitle: 'Windows Desktop App',
  winStep1: 'Open this link in Microsoft Edge or Google Chrome on Windows 10/11.',
  winStep2: 'Click the Install button above or the Install icon inside the browser address bar.',
  winStep3: 'Launch NOVA anytime from your Start Menu, Desktop, or Taskbar.',
  installWindowsBtn: 'Install for Windows',
  downloadShortcutBtn: 'Download Desktop Shortcut (.url)',
  androidAppTitle: 'Android Mobile App',
  scanWithPhone: 'Scan with Android camera',
  androidStep1: 'Open this link in Chrome, Brave, or Edge on your Android phone.',
  androidStep2: 'Tap Install App above, or tap the browser menu (⋮) → Install app / Add to Home screen.',
  androidStep3: 'NOVA appears in your app drawer and opens full-screen without browser bars.',
  installAndroidBtn: 'Install for Android',
  copyAppLink: 'Copy App Link',
  linkCopied: 'Link copied!',
  iosInstallTitle: 'iPhone & iPad (Safari)',
  iosInstallSteps: 'Tap the Share button in Safari, then choose "Add to Home Screen".',
  audioFile: 'Audio',
  anyFile: 'Any File',
  downloadApkBtn: 'Download APK',
  downloadExeBtn: 'Download EXE',
  apkNotReady: 'No native .apk binary uploaded yet — install instantly via browser below or attach ANDROID_APK_URL / releases/nova-messenger.apk.',
  exeNotReady: 'No native .exe installer uploaded yet — install instantly via browser below or attach WINDOWS_EXE_URL / releases/NOVA-Messenger-Setup.exe.',
  apkInvalidTarget: 'Download blocked: ANDROID_APK_URL points to a web page instead of a valid Android .apk binary. Use Install for Android below or set a direct .apk file URL.',
  exeInvalidTarget: 'Download blocked: WINDOWS_EXE_URL points to a web page instead of a valid Windows .exe binary (which causes "corrupted and unreadable" errors). Use Install for Windows or the Windows Shortcut (.url) below, or set a direct .exe file URL.',
  checkingReleases: 'Checking releases…',
  wallpaper: 'Chat Wallpaper',
  wallpaperSubtitle: 'Personalize your dark gradient background and subtle pattern overlay.',
  wallpaperPreview: 'Preview',
  curatedThemes: 'Dark Themes',
  customGradient: 'Custom Gradient',
  startColor: 'Start color',
  endColor: 'End color',
  gradientAngle: 'Direction',
  angleDiagonal: 'Diagonal',
  angleVertical: 'Vertical',
  angleReverse: 'Reverse',
  angleRadial: 'Radial',
  patternOverlay: 'Pattern Overlay',
  patternNone: 'None',
  patternDoodle: 'Doodle',
  patternGeometric: 'Geometric',
  patternDots: 'Dot Grid',
  patternTopographic: 'Topographic',
  patternOpacity: 'Pattern opacity',
  applyWallpaper: 'Apply Wallpaper',
  applyToThisChat: 'Apply to This Chat',
  resetDefault: 'Reset Default',
  useGlobalDefault: 'Use Global Default',
  usingGlobalDefault: 'Using global default',
  customForThisChat: 'Custom for this chat',
  changeWallpaper: 'Customize wallpaper',
  wallpaperSaved: 'Wallpaper updated',
  wallpaperReset: 'Wallpaper reset to default',
  sampleIncomingMsg: 'Dark mode looks super clean with this gradient.',
  sampleOutgoingMsg: 'Loving the subtle pattern behind the bubbles!',
  systemTray: 'System Tray',
  minimizeToTray: 'Minimize to tray',
  restoreWindow: 'Restore window',
  unreadMessagesCount: 'unread',
  noUnreadMessages: 'All caught up',
  muteNotifications: 'Mute sounds & alerts',
  unmuteNotifications: 'Unmute sounds & alerts',
  notificationsActive: 'Alerts active',
  notificationsMuted: 'Muted',
  mute1Hour: '1 hour',
  mute8Hours: '8 hours',
  muteAlways: 'Always',
  markAllRead: 'Mark all read',
  runningInTrayTitle: 'NOVA is running in the system tray',
  runningInTrayDesc: 'Encrypted messages and call alerts stay live while minimized. Use the tray dock in the bottom-right corner or restore the window anytime.',
  trayShortcutHint: 'Shortcut: Ctrl + Shift + M',
  voiceEffectsTitle: 'Voice FX',
  pitchAdjustLabel: 'Pitch shift',
  pitchShort: 'Pitch',
  monitorLabel: 'Monitor',
  liveMonitorTooltip: 'Hear your modulated voice live (use headphones to avoid echo)',
};

type DictKey = keyof typeof en;

const bn: Record<DictKey, string> = {
  chats: 'চ্যাট',
  updates: 'আপডেট',
  calls: 'কল',
  settings: 'সেটিংস',
  searchChats: 'চ্যাট খুঁজুন…',
  all: 'সব',
  unread: 'অপঠিত',
  groups: 'গ্রুপ',
  starred: 'তারকাচিহ্নিত',
  archived: 'আর্কাইভ',
  pinned: 'পিন করা',
  pinChat: 'পিন করুন',
  unpinChat: 'আনপিন করুন',
  archiveChat: 'আর্কাইভ করুন',
  unarchiveChat: 'আর্কাইভ থেকে সরান',
  markUnread: 'অপঠিত চিহ্নিত করুন',
  markRead: 'পঠিত চিহ্নিত করুন',
  mute: 'মিউট করুন',
  unmute: 'আনমিউট করুন',
  noConversations: 'এখনও কোনো কথোপকথন নেই',
  noConversationsDesc: 'একটি এনক্রিপ্টেড চ্যাট বা নতুন গ্রুপ শুরু করুন।',
  noArchived: 'কোনো আর্কাইভ করা চ্যাট নেই',
  newConversation: 'নতুন চ্যাট',
  selectConversation: 'একটি চ্যাট বেছে নিন',
  selectConversationDesc:
    'বাম পাশ থেকে চ্যাট নির্বাচন করুন অথবা ২ জিবি পর্যন্ত ফাইল পাঠানো ও কলিংসহ নতুন এনক্রিপ্টেড মেসেজ শুরু করুন।',
  startConversation: 'চ্যাট শুরু করুন',
  typing: 'টাইপ করছেন…',
  online: 'অনলাইন',
  connected: 'সংযুক্ত',
  reconnecting: 'পুনঃসংযোগ হচ্ছে…',
  connectionInterrupted: 'সংযোগ বিচ্ছিন্ন হয়েছে। সংযোগ ফিরলে মেসেজগুলো সিঙ্ক হবে।',
  messagePlaceholder: 'মেসেজ লিখুন…',
  editingMessage: 'মেসেজ সম্পাদনা',
  replyingTo: 'উত্তর দিচ্ছেন',
  sendFileUpTo2GB: 'ফাইল পাঠান (সর্বোচ্চ ২ জিবি)',
  directP2P: 'সরাসরি P2P',
  cloudStream: 'ক্লাউড স্ট্রিম',
  incomingFile: 'নতুন ফাইল আসছে',
  accept: 'গ্রহণ করুন',
  decline: 'প্রত্যাখ্যান',
  cancel: 'বাতিল',
  download: 'ডাউনলোড',
  save: 'সংরক্ষণ',
  delete: 'মুছুন',
  reply: 'উত্তর',
  copy: 'কপি',
  forward: 'ফরওয়ার্ড',
  edit: 'সম্পাদনা',
  star: 'স্টার',
  unstar: 'স্টার সরান',
  messageDeleted: 'মেসেজ মুছে ফেলা হয়েছে',
  voiceNote: 'ভয়েস নোট',
  photo: 'ছবি',
  video: 'ভিডিও',
  document: 'ফাইল',
  encryptedChat: 'এনক্রিপ্টেড চ্যাট',
  audioCall: 'অডিও কল',
  videoCall: 'ভিডিও কল',
  minimizeCall: 'ছোট করুন',
  expandCall: 'কল বড় করুন',
  endCall: 'কল শেষ',
  incomingAudioCall: 'অডিও কল আসছে',
  incomingVideoCall: 'ভিডিও কল আসছে',
  ongoingCall: 'কল চলছে',
  language: 'ভাষা',
  communicationEngine: 'ভিডিও ও চ্যাট ইঞ্জিন',
  builtInEngine: 'বিল্ট-ইন রিয়েল-টাইম (E2EE + WebRTC)',
  streamSdkEngine: 'অফিশিয়াল Stream SDK',
  streamConfigured: 'আপনার সার্ভার API কী দিয়ে Stream SDK সংযুক্ত।',
  streamNotConfigured:
    'অফিশিয়াল Stream ভিডিও, অডিও ও চ্যাট চালু করতে Settings → Secrets-এ STREAM_API_KEY এবং STREAM_API_SECRET যোগ করুন।',
  continueWithGoogle: 'Google দিয়ে চালিয়ে যান',
  signInWithCode: 'কোড দিয়ে সাইন ইন',
  linkExistingDevice: 'ডিভাইস লিঙ্ক করুন',
  sendVerificationCode: 'ভেরিফিকেশন কোড পাঠান',
  headline: 'নিরাপদ মেসেজিং ও কলিং, মোবাইল ও ডেস্কটপের জন্য।',
  subheadline:
    'এন্ড-টু-এন্ড এনক্রিপ্টেড চ্যাট, অফলাইন সিঙ্ক, ২ জিবি পর্যন্ত ফাইল পাঠানো এবং WebRTC বা Stream কলিং।',
  swipeToReplyHint: 'উত্তর দিতে ডানে সোয়াইপ করুন',
  emojiPicker: 'ইমোজি',
  moreReactions: 'আরও রিয়্যাকশন',
  backToOptions: 'ফিরে যান',
  messageOptions: 'মেসেজ অপশন',
  starMessage: 'মেসেজ স্টার করুন',
  unstarMessage: 'স্টার সরান',
  forwardMessage: 'মেসেজ ফরওয়ার্ড করুন',
  deleteMessage: 'মেসেজ মুছুন',
  loadingPreview: 'প্রিভিউ লোড হচ্ছে…',
  fileTooLarge: 'ফাইলটি সর্বোচ্চ ২ জিবি সীমা অতিক্রম করেছে।',
  transferComplete: 'ফাইল পাঠানো সম্পন্ন',
  transferCanceled: 'ফাইল ট্রান্সফার বাতিল হয়েছে',
  transferRejected: 'ফাইল ট্রান্সফার প্রত্যাখ্যাত',
  streamModeLabel: 'Stream ভিউ',
  classicModeLabel: 'E2EE ভিউ',
  installAppShort: 'অ্যাপ নিন',
  downloadAppsTitle: 'Windows ও Android-এ ডাউনলোড করুন',
  offlineCachedMode: 'অফলাইন মোড — সংরক্ষিত ডেটা ব্যবহার হচ্ছে।',
  appAlreadyInstalled: 'এই ডিভাইসে NOVA Messenger আগে থেকেই ইনস্টল করা আছে।',
  readyToInstall: 'অ্যাপ হিসেবে ইনস্টল করার জন্য প্রস্তুত',
  installWindowsSub: 'Start Menu ও Taskbar আইকনসহ আলাদা Windows উইন্ডোতে খুলবে।',
  installAndroidSub: 'Android হোম স্ক্রিনে সাধারণ অ্যাপের মতো যুক্ত হবে।',
  installNow: 'ইনস্টল করুন',
  windowsAppTitle: 'Windows ডেস্কটপ অ্যাপ',
  winStep1: 'Windows 10/11-এ Microsoft Edge অথবা Google Chrome-এ এই লিঙ্কটি খুলুন।',
  winStep2: 'উপরের Install বাটনে বা অ্যাড্রেস বারের ইনস্টল আইকনে ক্লিক করুন।',
  winStep3: 'Start Menu, Desktop বা Taskbar থেকে সরাসরি NOVA চালু করুন।',
  installWindowsBtn: 'Windows-এ ইনস্টল করুন',
  downloadShortcutBtn: 'ডেস্কটপ শর্টকাট ডাউনলোড (.url)',
  androidAppTitle: 'Android মোবাইল অ্যাপ',
  scanWithPhone: 'Android ক্যামেরা দিয়ে স্ক্যান করুন',
  androidStep1: 'আপনার Android ফোনে Chrome, Brave বা Edge ব্রাউজারে এই লিঙ্কটি খুলুন।',
  androidStep2: 'উপরের Install বাটনে ট্যাপ করুন, অথবা মেনু (⋮) → Install app / Add to Home screen দিন।',
  androidStep3: 'NOVA আপনার অ্যাপ ড্রয়ারে যুক্ত হবে এবং ফুল-স্ক্রিনে চালু হবে।',
  installAndroidBtn: 'Android-এ ইনস্টল করুন',
  copyAppLink: 'অ্যাপ লিঙ্ক কপি',
  linkCopied: 'লিঙ্ক কপি হয়েছে!',
  iosInstallTitle: 'iPhone ও iPad (Safari)',
  iosInstallSteps: 'Safari-তে Share বাটনে ট্যাপ করে "Add to Home Screen" বেছে নিন।',
  audioFile: 'অডিও',
  anyFile: 'যেকোনো ফাইল',
  downloadApkBtn: 'APK ডাউনলোড',
  downloadExeBtn: 'EXE ডাউনলোড',
  apkNotReady: 'এখনও কোনো .apk ফাইল আপলোড করা হয়নি — নিচে ব্রাউজার থেকে সরাসরি ইনস্টল করুন অথবা ANDROID_APK_URL / releases/nova-messenger.apk যুক্ত করুন।',
  exeNotReady: 'এখনও কোনো .exe ইনস্টলার আপলোড করা হয়নি — নিচে ব্রাউজার থেকে সরাসরি ইনস্টল করুন অথবা WINDOWS_EXE_URL / releases/NOVA-Messenger-Setup.exe যুক্ত করুন।',
  apkInvalidTarget: 'ডাউনলোড ব্লক করা হয়েছে: ANDROID_APK_URL একটি ওয়েব পেজে নির্দেশ করছে, আসল .apk ফাইলে নয়। নিচের ব্রাউজার ইনস্টল অপশন ব্যবহার করুন অথবা সরাসরি .apk লিঙ্ক দিন।',
  exeInvalidTarget: 'ডাউনলোড ব্লক করা হয়েছে: WINDOWS_EXE_URL একটি ওয়েব পেজে নির্দেশ করছে, আসল .exe ইনস্টলারে নয়। নিচে Windows অ্যাপ ইনস্টল বা শর্টকাট (.url) ব্যবহার করুন অথবা সরাসরি .exe লিঙ্ক দিন।',
  checkingReleases: 'রিলিজ যাচাই করা হচ্ছে…',
  wallpaper: 'চ্যাট ওয়ালপেপার',
  wallpaperSubtitle: 'ডার্ক গ্রেডিয়েন্ট থিম এবং হালকা প্যাটার্ন ওভারলে বেছে নিন।',
  wallpaperPreview: 'প্রিভিউ',
  curatedThemes: 'ডার্ক থিম',
  customGradient: 'কাস্টম গ্রেডিয়েন্ট',
  startColor: 'প্রথম রঙ',
  endColor: 'দ্বিতীয় রঙ',
  gradientAngle: 'দিকনির্দেশ',
  angleDiagonal: 'তির্যক',
  angleVertical: 'উল্লম্ব',
  angleReverse: 'বিপরীত',
  angleRadial: 'রেডিয়াল',
  patternOverlay: 'প্যাটার্ন ওভারলে',
  patternNone: 'কিছুই না',
  patternDoodle: 'ডুডল',
  patternGeometric: 'জ্যামিতিক',
  patternDots: 'ডট গ্রিড',
  patternTopographic: 'টপোগ্রাফিক',
  patternOpacity: 'প্যাটার্ন স্বচ্ছতা',
  applyWallpaper: 'ওয়ালপেপার সেভ করুন',
  applyToThisChat: 'এই চ্যাটে সেভ করুন',
  resetDefault: 'ডিফল্ট রিসেট',
  useGlobalDefault: 'গ্লোবাল ডিফল্ট ব্যবহার করুন',
  usingGlobalDefault: 'গ্লোবাল ডিফল্ট ব্যবহৃত হচ্ছে',
  customForThisChat: 'এই চ্যাটের জন্য কাস্টম',
  changeWallpaper: 'ওয়ালপেপার পরিবর্তন',
  wallpaperSaved: 'ওয়ালপেপার আপডেট হয়েছে',
  wallpaperReset: 'ওয়ালপেপার ডিফল্টে ফিরে গেছে',
  sampleIncomingMsg: 'এই ডার্ক গ্রেডিয়েন্ট থিমটা দেখতে খুব সুন্দর লাগছে।',
  sampleOutgoingMsg: 'মেসেজ বাবলের পেছনের হালকা প্যাটার্নটা দারুণ হয়েছে!',
  systemTray: 'সিস্টেম ট্রে',
  minimizeToTray: 'ট্রেতে মিনিমাইজ করুন',
  restoreWindow: 'উইন্ডো রিস্টোর করুন',
  unreadMessagesCount: 'অপঠিত',
  noUnreadMessages: 'সব পড়া হয়েছে',
  muteNotifications: 'শব্দ ও নোটিফিকেশন মিউট',
  unmuteNotifications: 'মিউট বন্ধ করুন',
  notificationsActive: 'অ্যালার্ট চালু',
  notificationsMuted: 'মিউট করা আছে',
  mute1Hour: '১ ঘণ্টা',
  mute8Hours: '৮ ঘণ্টা',
  muteAlways: 'সবসময়ের জন্য',
  markAllRead: 'সব পঠিত করুন',
  runningInTrayTitle: 'NOVA সিস্টেম ট্রেতে চালু আছে',
  runningInTrayDesc: 'মিনিমাইজ থাকা অবস্থায়ও এনক্রিপ্টেড মেসেজ ও কল সচল থাকবে। নিচের ডান কোণার ট্রে ডক থেকে বা নিচের বাটনে চাপ দিয়ে আবার খুলুন।',
  trayShortcutHint: 'শর্টকাট: Ctrl + Shift + M',
  voiceEffectsTitle: 'ভয়েস এফেক্ট',
  pitchAdjustLabel: 'পিচ পরিবর্তন',
  pitchShort: 'পিচ',
  monitorLabel: 'শুনুন',
  liveMonitorTooltip: 'আপনার পরিবর্তিত কণ্ঠ লাইভ শুনুন (হেডফোন ব্যবহার করুন)',
};

const DICTS: Record<LanguageCode, Record<DictKey, string>> = { en, bn };

interface LanguageContextValue {
  lang: LanguageCode;
  setLang: (next: LanguageCode) => void;
  t: (key: DictKey) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key) => en[key],
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>('en');

  useEffect(() => {
    void loadPref<string>('app_lang').then((stored) => {
      if (stored === 'bn' || stored === 'en') {
        setLangState(stored);
      }
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  function setLang(next: LanguageCode) {
    setLangState(next);
    void savePref('app_lang', next);
  }

  const t = (key: DictKey): string => DICTS[lang][key] ?? en[key];

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useLanguage();
  return (
    <div
      className={`inline-flex items-center rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5 ${
        compact ? 'text-[11px]' : 'text-xs'
      }`}
      role="group"
      aria-label="Language"
    >
      <button
        type="button"
        onClick={() => setLang('en')}
        className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
          lang === 'en' ? 'bg-[#4f8ef7] text-black' : 'text-[#9ca3af] hover:text-white'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLang('bn')}
        className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
          lang === 'bn' ? 'bg-[#4f8ef7] text-black' : 'text-[#9ca3af] hover:text-white'
        }`}
      >
        বাংলা
      </button>
    </div>
  );
}
