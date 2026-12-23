import {
  Activity, AlertTriangle, Ambulance, ArrowRightCircle, BarChart3, Bell, Calendar, CalendarPlus,
  Camera, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Clipboard, ClipboardCheck,
  Clock, Database, Download, Eye, EyeOff, FileText, FlaskConical, FolderKanban, Globe, HardDrive,
  Home, Image, Info, LayoutGrid, List, Lock, LogOut, Mail, MapPin, Menu, MessageSquare, Monitor,
  Moon, Phone, Plus, Printer, RefreshCw, Search, Server, Settings, ShieldCheck, SlidersHorizontal,
  Smartphone, Sparkles, Stethoscope, Sun, Target, User, UserPlus, Users, Video, Wifi, WifiOff, X,
} from "lucide-react";

const ICONS = {
  home: Home, grid: LayoutGrid, user: User, users: Users, userPlus: UserPlus, calendar: Calendar,
  calendarPlus: CalendarPlus, clipboard: Clipboard, clipboardCheck: ClipboardCheck, fileText: FileText,
  activity: Activity, target: Target, referral: ArrowRightCircle, flask: FlaskConical, bell: Bell,
  help: CircleHelp, logout: LogOut, phone: Phone, smartphone: Smartphone, shield: ShieldCheck,
  lock: Lock, globe: Globe, check: Check, checkCircle: CheckCircle2, clock: Clock, alert: AlertTriangle,
  info: Info, chevronRight: ChevronRight, chevronLeft: ChevronLeft, menu: Menu, x: X,
  stethoscope: Stethoscope, settings: SlidersHorizontal, cog: Settings, barChart: BarChart3, video: Video,
  camera: Camera, eye: Eye, eyeOff: EyeOff, download: Download, mapPin: MapPin, message: MessageSquare,
  refresh: RefreshCw, plus: Plus, search: Search, list: List, mail: Mail, printer: Printer,
  ambulance: Ambulance, moon: Moon, sun: Sun, monitor: Monitor, database: Database, wifi: Wifi,
  wifiOff: WifiOff, hardDrive: HardDrive, server: Server, image: Image, sparkles: Sparkles,
  folder: FolderKanban,
};

function Icon(props) {
  const Cmp = ICONS[props.name] || Info;
  return (
    <Cmp
      className={"icon" + (props.className ? " " + props.className : "")}
      size={props.size || 20}
      strokeWidth={props.strokeWidth || 2}
      aria-hidden="true"
      focusable="false"
    />
  );
}
export default Icon;
