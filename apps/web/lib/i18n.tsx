// Interface language: English, plus a Dhivehi (ދިވެހި) PREVIEW covering navigation, headings, buttons and
// status labels. Keys are the English strings, so anything without a translation simply stays in English.
// The Dhivehi below has not been reviewed by a native speaker.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'en' | 'dv';

const DV: Record<string, string> = {
  // navigation and shell
  Discover: 'ހޯދާ',
  'My Bookings': 'އަހަރެންގެ ބުކިންގ',
  'My bookings': 'އަހަރެންގެ ބުކިންގ',
  Waitlists: 'ވެއިޓްލިސްޓް',
  Analytics: 'އެނަލިޓިކްސް',
  'QR Check-In': 'ކިއުއާރް ޗެކް އިން',
  Settings: 'ސެޓިންގސް',
  'Sign out': 'ސައިން އައުޓް',
  Demo: 'ޑެމޯ',
  'Guided tour': 'ގައިޑެޑް ޓުއަރ',
  'Simulating…': 'ސިމިއުލޭޓް ކުރަނީ…',
  Reset: 'ރީސެޓް',
  Player: 'ކުޅޭ މީހާ',
  'Facility admin': 'ފެސިލިޓީ އެޑްމިން',
  'Super admin': 'ސުޕަރ އެޑްމިން',
  'Viewing as': 'ބަލަނީ',
  'Simulate busy Friday': 'ބިޒީ ހުކުރު ސިމިއުލޭޓް ކުރޭ',
  'Front desk: check-in, walk-ins and audit log': 'ފްރަންޓް ޑެސްކް: ޗެކް އިން، ވޯކް އިން އަދި އޯޑިޓް ލޮގް',
  'Near Me': 'ކައިރީގައި',
  // filters
  'All islands': 'ހުރިހާ ރަށްތައް',
  All: 'ހުރިހާ',
  Malé: 'މާލެ',
  Futsal: 'ފުޓްސަލް',
  Badminton: 'ބެޑްމިންޓަން',
  'Turf Football': 'ޓާފް ފުޓްބޯޅަ',
  Time: 'ގަޑި',
  List: 'ލިސްޓް',
  Map: 'މެޕް',
  Today: 'މިއަދު',
  Tomorrow: 'މާދަމާ',
  // discover and slots
  'Discover courts': 'ކޯޓްތައް ހޯދާ',
  Book: 'ބުކް ކުރޭ',
  Cancel: 'ކެންސަލް ކުރޭ',
  'Join waitlist': 'ވެއިޓްލިސްޓަށް ވަންނާ',
  Open: 'ހުސް',
  'Time slots': 'ގަޑިތައް',
  Selected: 'ޚިޔާރުކުރެވިފައި',
  Held: 'ހޯލްޑްކުރެވިފައި',
  Waitlist: 'ވެއިޓްލިސްޓް',
  Past: 'ފާއިތުވި',
  'Your booking': 'ތިބާގެ ބުކިންގ',
  'Your hold': 'ތިބާގެ ހޯލްޑް',
  'In checkout': 'ބުކްކުރަމުން',
  'Locked / booked': 'ބުކްކުރެވިފައި',
  'Waitlist only': 'ވެއިޓްލިސްޓް އެކަނި',
  // statuses
  Confirmed: 'ކަށަވަރުކުރެވިފައި',
  'Checked in': 'ޗެކް އިން ވެފައި',
  Cancelled: 'ކެންސަލްކުރެވިފައި',
  Expired: 'ހަމަވެއްޖެ',
  Approved: 'ތަސްދީޤުކުރެވިފައި',
  Dismissed: 'ބަލައިނުގަނެފައި',
  Waitlisted: 'ވެއިޓްލިސްޓްގައި',
  Offer: 'އޮފަރ',
  // bookings
  all: 'ހުރިހާ',
  upcoming: 'އަންނަ',
  past: 'ފާއިތުވި',
  cancelled: 'ކެންސަލްކުރެވިފައި',
  'Show pass': 'ޕާސް ދައްކާ',
  // waitlists
  'Waitlists & slot holds': 'ވެއިޓްލިސްޓް އަދި ހޯލްޑް',
  'Your queue': 'ތިބާގެ ކިއު',
  'Offer preferences': 'އޮފަރގެ ޚިޔާރުތައް',
  'Claim slot': 'ގަޑި ނަގާ',
  Decline: 'ބަލައިނުގަންނާ',
  Leave: 'ބޭރަށް ނިކުމެ',
  'Skip the wait': 'އިންތިޒާރު ދޫކޮށްލާ',
  // admin
  'Operations hub': 'އޮޕަރޭޝަންސް ހަބް',
  'Occupancy by day and hour': 'ދުވަހާއި ގަޑިއިރުގެ އޮކިއުޕެންސީ',
  'Demand forecast': 'ޑިމާންޑް ފޯކާސްޓް',
  'Model accuracy': 'މޮޑެލްގެ ސައްހަކަން',
  'How the forecast was checked': 'ފޯކާސްޓް ޗެކްކުރި ގޮތް',
  'Dynamic pricing recommendations': 'ޑައިނަމިކް ޕްރައިސިންގ ލަފާ',
  'Advisory only': 'ލަފާ އެކަނި',
  'Re-run': 'އަލުން ހިންގާ',
  'Generate suggestions': 'ލަފާ ހަދާ',
  Approve: 'ތަސްދީޤުކުރޭ',
  Dismiss: 'ބަލައިނުގަންނާ',
  Facility: 'ފެސިލިޓީ',
  Court: 'ކޯޓް',
  Slot: 'ގަޑި',
  'Current rate': 'މިހާރުގެ ރޭޓް',
  Suggested: 'ލަފާކުރި',
  Decision: 'ނިންމުން',
  'Occupancy (7 days)': 'އޮކިއުޕެންސީ (7 ދުވަސް)',
  'Bookings today': 'މިއަދުގެ ބުކިންގ',
  'Blocked overlaps (7 days)': 'ހުއްޓުވި އޯވަލެޕް (7 ދުވަސް)',
  'No-show rate (30 days)': 'ނާންނަ ރޭޓް (30 ދުވަސް)',
  // front desk
  'QR check-in & audit log': 'ކިއުއާރް ޗެކް އިން އަދި އޯޑިޓް ލޮގް',
  Scanner: 'ސްކޭނަރ',
  'Check in': 'ޗެކް އިން',
  'Use a sample pass': 'ނަމޫނާ ޕާސް ބޭނުންކުރޭ',
  'Verify now': 'މިހާރު ވެރިފައި ކުރޭ',
  'Booking audit log': 'ބުކިންގ އޯޑިޓް ލޮގް',
  'Walk-in booking': 'ވޯކް އިން ބުކިންގ',
  'Player’s name': 'ކުޅޭ މީހާގެ ނަން',
  Event: 'ހާދިސާ',
  // settings, login
  Profile: 'ޕްރޮފައިލް',
  'Language': 'ބަސް',
};

interface Ctx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}
const LangContext = createContext<Ctx>({ lang: 'en', setLang: () => undefined, t: (k) => k });

let memory: Lang = 'en';
const read = (): Lang => {
  try {
    const v = localStorage.getItem('cp:lang');
    if (v === 'dv' || v === 'en') return v;
  } catch {
    /* storage may be blocked in a sandboxed frame */
  }
  return memory;
};

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(read);
  const setLang = useCallback((l: Lang) => {
    memory = l;
    try {
      localStorage.setItem('cp:lang', l);
    } catch {
      /* keep it in memory */
    }
    setLangState(l);
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang === 'dv' ? 'dv' : 'en';
    el.dir = lang === 'dv' ? 'rtl' : 'ltr';
  }, [lang]);
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      let s = lang === 'dv' ? (DV[key] ?? key) : key;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
      return s;
    },
    [lang],
  );
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export const useT = () => useContext(LangContext).t;
export const useLang = () => useContext(LangContext);

/** Inline translation for a plain string child: <T>Waitlists</T>. */
export function T({ children }: { children: string }) {
  return <>{useT()(children)}</>;
}
