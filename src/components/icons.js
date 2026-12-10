import {
  createIcons, LayoutDashboard, CandlestickChart, Building2, BriefcaseBusiness, Wallet, Trophy, Shield, Rss, LogOut,
  TrendingUp, TrendingDown, Minus, Search, ArrowUpDown, X, Check, CircleAlert, Info, Wifi, WifiOff, FlaskConical,
  PackagePlus, Megaphone, Headset, Handshake, HeartHandshake, Clock, Users, Coins, ChartLine, Activity, Vote,
  ChevronRight, Plus, Pencil, Upload, Play, Pause, Square, RotateCcw, Settings, Bell, Menu, Mail, Lock, User,
  KeyRound, Eye, EyeOff, Sparkles, Zap, Ban, CircleCheck, History, Landmark, PieChart, Gauge, Layers, Crown, Rocket,
  ArrowUpRight, ArrowDownRight, Megaphone as Notice, Database, LogIn, UserPlus, RefreshCw, Gavel, CalendarDays, Hash, Sun, Moon,
} from 'lucide';

const icons = {
  LayoutDashboard, CandlestickChart, Building2, BriefcaseBusiness, Wallet, Trophy, Shield, Rss, LogOut, TrendingUp,
  TrendingDown, Minus, Search, ArrowUpDown, X, Check, CircleAlert, Info, Wifi, WifiOff, FlaskConical, PackagePlus,
  Megaphone, Headset, Handshake, HeartHandshake, Clock, Users, Coins, ChartLine, Activity, Vote, ChevronRight, Plus,
  Pencil, Upload, Play, Pause, Square, RotateCcw, Settings, Bell, Menu, Mail, Lock, User, KeyRound, Eye, EyeOff,
  Sparkles, Zap, Ban, CircleCheck, History, Landmark, PieChart, Gauge, Layers, Crown, Rocket, ArrowUpRight,
  ArrowDownRight, Notice, Database, LogIn, UserPlus, RefreshCw, Gavel, CalendarDays, Hash, Sun, Moon,
};

export const icon = (name, cls = '') => `<i data-lucide="${name}" class="ico ${cls}"></i>`;

let pending = false;
/** DOM에 추가된 data-lucide 요소를 SVG로 변환(프레임당 1회) */
export function renderIcons() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    createIcons({ icons, attrs: { 'stroke-width': 1.8 } });
  });
}
