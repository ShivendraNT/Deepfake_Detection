/** Human labels for reason codes. Raw detector scores are never present in the payload. */

const LABELS: Record<string, string> = {
  FLOOR_K1_KNOWN_IN_PATTERN: 'Known payee, usual amount',
  FLOOR_K2_OUT_OF_PATTERN: 'Known payee, out-of-pattern amount',
  FLOOR_N1_NEW_SMALL: 'New payee, small amount',
  FLOOR_N2_NEW_LARGE: 'New payee above the small-payment limit',
  FLOOR_C1_BANK_CHANGED: 'Bank details differ from the vendor master',
  FLOOR_T1_TRUST_ANCHOR: 'Change to a saved trust anchor',
  FLOOR_D1_DATA_REQUEST: 'No payment in this item',
  FLOOR_NONE: 'No pending payment yet',
  EMAIL_DMARC_FAIL: 'Sender domain failed DMARC',
  EMAIL_LOOKALIKE_DOMAIN: 'Look-alike sender domain',
  EMAIL_REPLYTO_MISMATCH: 'Reply-to differs from the sender',
  EMAIL_FREEMAIL_CORPORATE: 'Corporate claim from a free mailbox',
  DOC_ACCOUNT_MISMATCH: 'Invoice account differs from the master',
  DOC_PDF_EDITED: 'PDF edit metadata found',
  AV_DESYNC: 'Audio/Video Desync: Speech does not match lip movements',
  VOICE_CLONE_DETECTED: 'Voice check: sounds machine-made',
  VIDEO_DEEPFAKE_DETECTED: 'Deepfake Video: Face manipulation detected',
  VOICE_INCONCLUSIVE: 'Voice Analysis: Inconclusive audio sample',
  VOICE_LIKELY_SYNTHETIC: 'Voice check: sounds machine-made (two windows in a row)',
  VIDEO_INCONCLUSIVE: 'Face check: unsure, or the face was too small / dark to judge',
  VIDEO_LIKELY_SYNTHETIC: 'Face check: swapped or AI-made face in two windows in a row',
  VIDEO_NO_SIGNS: 'Face check: no deepfake signs (not proof)',
  IMAGE_FACE_INCONCLUSIVE: 'Photo face check: unsure, or no face large enough to judge',
  IMAGE_FACE_LIKELY_SYNTHETIC: 'Photo face check: swapped or AI-made face',
  IMAGE_FACE_SUSPICIOUS: 'Photo face check: face looks unusual, confirm another way',
  VIDEO_SUSPICIOUS: 'Face check: face looks unusual, confirm another way',
  VOICE_SUSPICIOUS: 'Voice check: voice sounds unusual, call back on a known number',
  IMAGE_FACE_NO_SIGNS: 'Photo face check: no deepfake signs (not proof)',
  VOICE_UNSEALED_CLAIMED_EXEC: 'Claims to be an executive, but carries no VoiceSeal',
  TEXT_SCAM_LIKELY: 'The wording matches known scam messages',
  CROSS_CHANNEL_SEQUENCE: 'The same request arrived over more than one channel',
  CROSS_CHANNEL_URGENT_BYPASS: 'Urgent request to skip checks, across channels',
  DOC_NO_ISSUES: 'Document: no issues found (not proof)',
  EMAIL_AUTH_PASS: 'Sender authentication passed (not proof of intent)',
  EMAIL_BANK_NOT_BANK_IN: 'Claims to be a bank but is not from a .bank.in domain',
  VOICE_NO_SIGNS: 'Voice check: no signs of cloning (not proof)',
  VOICE_SEALED: 'Voice carries a valid VoiceSeal from this device',
  SEAL_PRESENCE_CONFLICT: 'VoiceSeal says the claimed person was not on this call',
  FILE_EXTENSION_MISMATCH: 'File type does not match its name',
  AUDIO_SPLICE: 'Recording looks joined from separate pieces',
  OOB_APPROVED: 'Confirmed by the approver on their own phone',
  OOB_DENIED: 'The approver said they did not ask for this',
  ASK_NEW_ACCOUNT: 'Asked to pay a new account',
  ASK_CREDENTIAL: 'Asked for an OTP, PIN or password',
  ASK_REMOTE_ACCESS: 'Asked to install remote access (AnyDesk/TeamViewer)',
  ASK_SECRECY: 'Asked to keep transaction confidential/secret',
  ASK_BYPASS: 'Asked to bypass normal maker-checker approval',
  ASK_UNUSUAL_PAYMENT_METHOD: 'Unusual payment method instruction',
  ASK_PAYEE_CHANGE: 'Asked to change beneficiary payee',
  STYLE_PRESSURE: 'High-pressure urgency or authority coercion',
  WATCHLIST_HIT: 'Matches the watchlist',
  MULTI_GROUP_STRONG: 'Independent forensic checks agree',
  GREY_FLAG: 'A check could not complete',
}

export function reasonLabel(code: string): string {
  if (LABELS[code]) return LABELS[code]
  return code
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export const BAND_COPY: Record<
  string,
  { label: string; text: string; border: string; bg: string }
> = {
  PASS: {
    label: 'PASS',
    text: 'text-mint-300',
    border: 'border-mint-400/30',
    bg: 'bg-mint-400/10',
  },
  VERIFY: {
    label: 'VERIFY',
    text: 'text-amber-300',
    border: 'border-amber-400/30',
    bg: 'bg-amber-400/10',
  },
  HOLD: {
    label: 'HOLD',
    text: 'text-rose-300',
    border: 'border-rose-400/30',
    bg: 'bg-rose-400/10',
  },
}
