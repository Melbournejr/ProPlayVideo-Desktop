import { ThemeEngineId } from "../types";

export interface ThemeEngineMeta {
  id: ThemeEngineId;
  title: string;
  subtitle: string;
  badge: string;
}

export interface AccentPreset {
  id: string;
  name: string;
  primary: string;
  secondary: string;
}

export interface SubVariantPreset {
  id: string;
  engineId: ThemeEngineId;
  name: string;
  primary: string;
  bgTop: string;
  bgBottom: string;
  cardBg: string;
}

export const THEME_ENGINES: ThemeEngineMeta[] = [
  {
    id: "liquid_glass",
    title: "Apple Liquid Glass",
    subtitle: "K\u00EDnh quang h\u1ECDc 5 l\u1EDBp, h\u1ED7 tr\u1EE3 S\u00E1ng & T\u1ED1i",
    badge: "Glass"
  },
  {
    id: "cinema_showcase",
    title: "Cinema Showcase",
    subtitle: "Hero Banner 16:9, th\u1EBB \u1EA3nh l\u1EDBn & HUD r\u1EA1p phim",
    badge: "Cinema"
  },
  {
    id: "pro_monitor",
    title: "Pro Monitor Hi-Res",
    subtitle: "Kim lo\u1EA1i phay x\u01B0\u1EDBc, font k\u1EF9 thu\u1EADt & th\u01B0\u1EDBc chia",
    badge: "Walkman"
  },
  {
    id: "pure_amoled",
    title: "Pure AMOLED Minimal",
    subtitle: "\u0110en #000000, kh\u00F4ng khung card, \u0111\u01B0\u1EDDng k\u1EBB m\u1EA3nh",
    badge: "OLED"
  }
];

export const GLASS_ACCENTS: AccentPreset[] = [
  { id: "apple_ice", name: "Apple System Blue", primary: "#0EA5E9", secondary: "#6366F1" },
  { id: "aurora_emerald", name: "Apple Mint & Teal", primary: "#10B981", secondary: "#14B8A6" },
  { id: "sunset_magenta", name: "Apple Pink & Indigo", primary: "#EC4899", secondary: "#8B5CF6" },
  { id: "gold_champagne", name: "Apple Starlight Amber", primary: "#F59E0B", secondary: "#D97706" }
];

export const SUB_VARIANTS: SubVariantPreset[] = [
  { id: "cinema_netflix", engineId: "cinema_showcase", name: "R\u1EA1p \u0110\u1ECF Netflix", primary: "#E50914", bgTop: "#140708", bgBottom: "#080506", cardBg: "#1A1113" },
  { id: "cinema_imax", engineId: "cinema_showcase", name: "Ph\u00F2ng Chi\u1EBFu IMAX Gold", primary: "#FFC107", bgTop: "#080E18", bgBottom: "#05080F", cardBg: "#121C2E" },
  { id: "cinema_velvet", engineId: "cinema_showcase", name: "Nhung T\u00EDm VIP", primary: "#E879F9", bgTop: "#120818", bgBottom: "#09040D", cardBg: "#221230" },

  { id: "pro_gold", engineId: "pro_monitor", name: "V\u00E0ng \u0110\u1ED3ng Signature", primary: "#D4AF37", bgTop: "#131316", bgBottom: "#0B0B0D", cardBg: "#212228" },
  { id: "pro_titanium", engineId: "pro_monitor", name: "X\u00E1m Titan Phay X\u01B0\u1EDBc", primary: "#38BDF8", bgTop: "#111418", bgBottom: "#090B0E", cardBg: "#1F252C" },
  { id: "pro_copper", engineId: "pro_monitor", name: "\u0110\u1ED3ng \u0110\u1ECF & Carbon", primary: "#FF7043", bgTop: "#14100E", bgBottom: "#0A0807", cardBg: "#241D1A" },

  { id: "amoled_crimson", engineId: "pure_amoled", name: "Nothing Red", primary: "#FF2E4C", bgTop: "#000000", bgBottom: "#000000", cardBg: "#000000" },
  { id: "amoled_white", engineId: "pure_amoled", name: "Swiss Mono White", primary: "#FFFFFF", bgTop: "#000000", bgBottom: "#000000", cardBg: "#000000" },
  { id: "amoled_emerald", engineId: "pure_amoled", name: "OLED Matrix Emerald", primary: "#00E676", bgTop: "#000000", bgBottom: "#000000", cardBg: "#000000" }
];

export function resolveThemeCssVars(engine: ThemeEngineId, subVariantId: string, glassAccentId: string, lightMode: boolean): Record<string, string> {
  if (engine === "liquid_glass") {
    const acc = GLASS_ACCENTS.find(a => a.id === glassAccentId) ?? GLASS_ACCENTS[0];
    if (lightMode) {
      return {
        "--accent": acc.primary,
        "--accent-2": acc.secondary,
        "--bg-top": "#F3F6FA",
        "--bg-bottom": "#E2E8F0",
        "--card-bg": "rgba(255, 255, 255, 0.88)",
        "--card-border": "rgba(15, 23, 42, 0.10)",
        "--text-primary": "#0F172A",
        "--text-secondary": "#475569",
        "--radius-card": "20px",
        "--radius-btn": "999px",
        "--glass-bg": "rgba(255, 255, 255, 0.78)",
        "--glass-rim": "rgba(15, 23, 42, 0.14)"
      };
    }
    return {
      "--accent": acc.primary,
      "--accent-2": acc.secondary,
      "--bg-top": "#070A10",
      "--bg-bottom": "#05070C",
      "--card-bg": "rgba(18, 23, 34, 0.86)",
      "--card-border": "rgba(255, 255, 255, 0.09)",
      "--text-primary": "#F8FAFC",
      "--text-secondary": "#94A3B8",
      "--radius-card": "20px",
      "--radius-btn": "999px",
      "--glass-bg": "rgba(20, 28, 42, 0.56)",
      "--glass-rim": "rgba(255, 255, 255, 0.34)"
    };
  }

  const sub = SUB_VARIANTS.find(v => v.engineId === engine && v.id === subVariantId)
    ?? SUB_VARIANTS.find(v => v.engineId === engine)
    ?? SUB_VARIANTS[0];

  const isPro = engine === "pro_monitor";
  const isAmoled = engine === "pure_amoled";
  return {
    "--accent": sub.primary,
    "--accent-2": sub.primary,
    "--bg-top": sub.bgTop,
    "--bg-bottom": sub.bgBottom,
    "--card-bg": isAmoled ? "#000000" : sub.cardBg,
    "--card-border": isPro ? `${sub.primary}66` : isAmoled ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.09)",
    "--text-primary": "#F8FAFC",
    "--text-secondary": "#94A3B8",
    "--radius-card": isPro ? "6px" : isAmoled ? "0px" : "18px",
    "--radius-btn": isPro ? "6px" : "999px",
    "--glass-bg": isAmoled ? "rgba(0,0,0,0.92)" : isPro ? "rgba(26,28,34,0.92)" : "rgba(18,14,22,0.68)",
    "--glass-rim": isPro ? `${sub.primary}88` : "rgba(255,255,255,0.24)"
  };
}