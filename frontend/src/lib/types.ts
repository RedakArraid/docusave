export interface MarketPlan {
  price: number;
  quota_mb: number;
  description: string;
}

export interface MarketProfile {
  code: string;
  label: string;
  locale: string;
  timezone: string;
  prefix: string;
  mobile: string;
  currency: string;
  categories: string[];
  wallets: string[];
  sms: string | null;
  checkout: string | null;
  plans: Record<string, MarketPlan>;
}

export interface OrgMembership {
  id: string;
  name: string;
  market_code: string;
  role: 'owner' | 'hr' | 'auditor';
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  market_code: string;
  market: MarketProfile;
  reception_code: string;
  email_verified: boolean;
  totp_enabled: boolean;
  account_type: 'employee' | 'hr';
  pending_acks: number;
  is_admin: boolean;
  plan: string;
  plan_expires_at: string | null;
  quota_bytes: number;
  used_bytes: number;
  organizations: OrgMembership[];
  created_at: string;
}

export interface FolderItem {
  id: string;
  name: string;
  is_system: boolean;
  doc_count: number;
}

export interface DocumentItem {
  id: string;
  folder_id: string | null;
  folder_name: string;
  name: string;
  source: string;
  ext: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  due_date: string;
  favorite: boolean;
  trashed: boolean;
  status: 'quarantine' | 'scanning' | 'ready' | 'infected' | 'failed';
  av_status: string;
  ocr_status: string;
  ocr_excerpt: string;
  error_message: string;
  kek_version: number;
  delivery_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size?: number;
  pages: number;
}

export interface ShareItem {
  id: string;
  document_id: string;
  document_name: string;
  ext: string;
  pin_required: boolean;
  max_downloads: number;
  download_count: number;
  expires_at: string;
  created_at: string;
}

export interface DeliveryItem {
  id: string;
  sender_label: string;
  document_name: string;
  recipient_document_id: string | null;
  sha256: string;
  acknowledged_at: string | null;
  created_at: string;
}

export interface CollectorItem {
  id: string;
  label: string;
  folder_id: string | null;
  folder_name: string;
  enabled: boolean;
  received_count: number;
  last_received_at: string | null;
  created_at: string;
}

export interface ExportJobItem {
  id: string;
  status: string;
  file_count: number;
  size_bytes: number;
  error: string;
  created_at: string;
  completed_at: string | null;
}

export interface AuditEventItem {
  id: number;
  action: string;
  resource_type: string;
  resource_id: string;
  ip_address: string;
  metadata: Record<string, unknown>;
  prev_hash: string;
  entry_hash: string;
  created_at: string;
}

export interface SessionItem {
  id: string;
  client_kind: string;
  user_agent: string;
  ip_address: string;
  created_at: string;
  last_used_at: string;
  current: boolean;
}
