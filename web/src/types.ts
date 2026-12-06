export type Role = "owner" | "office" | "technician" | "viewer" | "customer" | "platform_admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  active: boolean;
  customer_id: string | null;
  last_login: string | null;
}

export interface Branding {
  company_name: string;
  primary_color: string;
  secondary_color: string;
  logo_url: string | null;
  phone: string | null;
  currency: string;
}

export interface CompanySettings {
  company_name: string;
  logo_key: string | null;
  primary_color: string;
  secondary_color: string;
  address: string | null;
  phone: string | null;
  licence_number: string | null;
  sender_email: string | null;
  report_template: string;
  quote_template: string;
  quote_terms: string | null;
  quote_valid_days: number;
  tax_rate: string;
  currency: string;
  technicians_see_prices: boolean;
  office_sees_margins: boolean;
  platform_admin_allowed: boolean;
  ai_tone: string;
}

export interface Customer {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  billing_address: string | null;
}

export interface Site {
  id: string;
  customer_id: string;
  name: string;
  address: string;
  access_notes: string | null;
  lat: number | null;
  lng: number | null;
}

export interface Asset {
  id: string;
  site_id: string;
  type: string;
  location: string | null;
  make_model: string | null;
  serial: string | null;
  install_date: string | null;
  last_inspected: string | null;
}

export interface PriceItem {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit: string;
  unit_price: string;
  unit_cost: string | null;
  labour_hours: string | null;
  active: boolean;
}

export type InspectionStatus =
  | "scheduled"
  | "in_progress"
  | "submitted"
  | "processing"
  | "draft_ready"
  | "in_review"
  | "approved"
  | "sent"
  | "needs_attention"
  | "cancelled";

export type Severity = "critical" | "major" | "minor";

export interface Finding {
  id: string;
  inspection_id: string;
  asset_id: string | null;
  location_text: string | null;
  category: string | null;
  description: string | null;
  severity: Severity | null;
  recommended_action: string | null;
  price_item_id: string | null;
  quantity: string;
  technician_notes: string | null;
  source: "ai" | "human";
  ai_confidence: number | null;
  needs_review: boolean;
}

export interface Inspection {
  id: string;
  site_id: string;
  technician_id: string | null;
  type: string;
  status: InspectionStatus;
  scheduled_for: string | null;
  started_at: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  sent_at: string | null;
  summary: string | null;
  technician_notes: string | null;
  error: string | null;
}

export interface InspectionDetail extends Inspection {
  findings: Finding[];
}

export interface Media {
  id: string;
  inspection_id: string;
  finding_id: string | null;
  kind: "photo" | "audio";
  content_type: string;
  uploaded: boolean;
  transcript: string | null;
  taken_at: string | null;
}

export type QuoteStatus = "draft" | "approved" | "sent" | "viewed" | "accepted" | "declined" | "expired";

export interface QuoteLine {
  id: string;
  finding_id: string | null;
  price_item_id: string | null;
  position: number;
  description: string;
  quantity: string;
  unit_price: string;
  line_total: string;
}

export interface Quote {
  id: string;
  inspection_id: string;
  customer_id: string;
  number: string;
  version: number;
  status: QuoteStatus;
  subtotal: string;
  tax: string;
  total: string;
  currency: string;
  valid_until: string | null;
  approved_at: string | null;
  sent_at: string | null;
  decided_at: string | null;
  lines: QuoteLine[];
  cost_total?: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  user_id: string | null;
  user_role: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string | null;
}

export interface DashboardSummary {
  inspections: { scheduled: number; in_progress: number; waiting_for_review: number; processing: number };
  quotes: {
    open_value: string;
    open_over_7_days: number;
    accepted_this_month: string;
    declined_this_month: string;
    gross_margin_this_month?: string;
  };
}

export interface PublicQuote {
  number: string;
  version: number;
  status: QuoteStatus;
  company_name: string;
  customer_name: string;
  site_name: string;
  site_address: string;
  currency: string;
  subtotal: string;
  tax: string;
  total: string;
  valid_until: string | null;
  lines: QuoteLine[];
  newer_version_exists: boolean;
}
