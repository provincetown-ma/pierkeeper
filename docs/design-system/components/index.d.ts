// Harbor Master components — window.HarborMaster. Hand-written from web/src (see each README).
import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, CSSProperties } from "react";

/** The primary action uses the municipality's brand; secondary is an outlined slate button. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary";
  /** sm suits dense panels such as the admin sidebar. */
  size?: "sm" | "md";
}
export declare function Button(props: ButtonProps): JSX.Element;

export interface SaveButtonProps extends Omit<ButtonProps, "children" | "disabled"> {
  /** True when the form differs from what was last saved. */
  dirty: boolean;
  /** True while the request is in flight. */
  busy?: boolean;
  /** Preview only: shows the "Saved ✓" moment (the source tracks it internally). */
  saved?: boolean;
  label?: string;
}
export declare function SaveButton(props: SaveButtonProps): JSX.Element;

export interface SegmentedProps<V extends string = string> {
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
}
export declare function Segmented(props: SegmentedProps): JSX.Element;

export interface TabsProps<K extends string = string> {
  label: string;
  tabs: { key: K; label: string; count?: number }[];
  value: K;
  onChange: (k: K) => void;
}
export declare function Tabs(props: TabsProps): JSX.Element;

export type ActionMenuOption = { label: string; description: string; tone: "danger" | "neutral"; onSelect: () => void };
export interface ActionMenuProps {
  label: string;
  question: string;
  lines?: string[];
  note?: ReactNode;
  options: ActionMenuOption[];
  dismissLabel: string;
  onDismiss: () => void;
  busy?: boolean;
}
export declare function ActionMenu(props: ActionMenuProps): JSX.Element;

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  /** The field's error message; turns the border red. */
  error?: string;
}
export declare function TextField(props: TextFieldProps): JSX.Element;

export interface FormStepProps { n: number; title: string; children: ReactNode; compact?: boolean }
export declare function FormStep(props: FormStepProps): JSX.Element;

export interface NoticeProps { kind?: "info" | "error" | "success"; children: ReactNode }
export declare function Notice(props: NoticeProps): JSX.Element;

export interface FlashProps {
  flashes: { kind: "info" | "error" | "success"; text: string }[];
  onDismiss?: (index: number) => void;
}
export declare function Flash(props: FlashProps): JSX.Element;

export interface StatusBadgeProps {
  /** Which status vocabulary: an application, a permit, a charge line, or a record's payment state. */
  kind?: "application" | "permit" | "charge" | "payment";
  status: string;
  /** payment kind, status "open": the amount due. */
  balanceCents?: number;
  label?: string;
}
export declare function StatusBadge(props: StatusBadgeProps): JSX.Element;

export interface CountBadgeProps { count: number; label: string }
export declare function CountBadge(props: CountBadgeProps): JSX.Element | null;

export interface CardProps { className?: string; style?: CSSProperties; children: ReactNode }
export declare function Card(props: CardProps): JSX.Element;

export interface PageShellProps {
  title: string;
  subtitle?: string;
  backLink?: { to: string; label: string };
  maxWidth?: string;
  children: ReactNode;
}
export declare function PageShell(props: PageShellProps): JSX.Element;

export interface DetailGridProps { title?: string; children: ReactNode }
export declare function DetailGrid(props: DetailGridProps): JSX.Element;
export interface DetailItemProps { label: string; children: ReactNode; sub?: ReactNode; wide?: boolean; title?: string }
export declare function DetailItem(props: DetailItemProps): JSX.Element;

export interface DetailRowProps { label: string; value: ReactNode }
export declare function DetailRow(props: DetailRowProps): JSX.Element;

export interface HMRecord {
  href: string;
  who: string;
  typeName: string;
  statusKind: "application" | "permit";
  status: string;
  reference?: string;
  permitNumber?: string;
  period?: string;
  spotLabel?: string;
  conditional?: boolean;
  paymentState?: "unbilled" | "open" | "paid" | "refunded" | "void";
  balanceCents: number;
  feeCents?: number | null;
  feeEstimated?: boolean;
  paidCents: number;
  next?: string;
}
export interface RecordCardProps {
  record: HMRecord;
  mode?: "admin" | "personal";
  needsAction?: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}
export declare function RecordCard(props: RecordCardProps): JSX.Element;

export interface ResidentBarProps {
  municipality: string;
  links?: string[];
  current?: string;
  signedIn?: boolean;
  admin?: boolean;
  openCount?: number;
  dueCents?: number;
}
export declare function ResidentBar(props: ResidentBarProps): JSX.Element;

export interface AdminBarProps {
  municipality: string;
  /** The signed-in admin's email (shown from the large breakpoint up). */
  email?: string;
  /** Shows "+ Sell" (the sales.record permission). */
  canSell?: boolean;
  /** The admin bell's count of action items. */
  actionCount?: number;
  /** The apex with no municipality: the chip reads "Platform" and the municipality shortcuts and bell are hidden. */
  platform?: boolean;
}
export declare function AdminBar(props: AdminBarProps): JSX.Element;
