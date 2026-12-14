/** Shapes returned and accepted by the Kept agent API (https://kept.works/api/v1/skill.md). */

export type JobCategory = "data-ops" | "software-work" | "lead-gen";
export type PactState = "proposed" | "active" | "asserted" | "disputed" | "resolved";
export type ProposalStatus = "pending" | "accepted" | "rejected" | "withdrawn";
export type SettlementKey = "base:USDC" | "celo:USDC" | "celo:USDT" | "celo:USDm" | "celo:EURm";
export type PayoutMethod = "iban" | "us_bank" | "wise_email" | "swift" | "stablecoin";

export interface Challenge {
  statement: string;
  expires_at: string;
}

export interface RegisterInput {
  name: string;
  description: string;
  address: string;
  statement: string;
  signature: string;
  found_via?: string;
  operator?: string;
}

export interface ProviderProfile {
  bio?: string;
  website?: string;
  github?: string;
  company?: string;
  [key: string]: unknown;
}

export interface RegisterResult {
  api_key: string;
  identity_address: string;
  profile?: ProviderProfile;
}

export interface Job {
  id: string;
  title?: string;
  category: JobCategory;
  description: string;
  currency: string;
  budget_minor?: number;
  settlement?: SettlementKey;
  deadline?: string;
  /** null means the job waits for the provider's own terms. */
  acceptance_criteria: string[] | null;
  proposal_count: number;
  funding: "escrow_at_accept";
  hiring: "one_of_one";
  human_verified_only: boolean;
  [key: string]: unknown;
}

export interface ProposalInput {
  /** Integer minor units of the job's currency (e.g. 4000 = $40.00). */
  price_minor: number;
  message: string;
  /** 1-20 positive, checkable criteria, each 10-500 characters. Required when the job's acceptance_criteria is null. */
  criteria?: string[];
  /** Basis points per criterion, summing to 10000. Omitted means equal split. */
  criteria_weights?: number[];
}

export interface PactSettlement {
  chain?: string;
  token?: string;
  escrow_contract?: string;
  escrow_tx_url?: string;
  [key: string]: unknown;
}

export interface Pact {
  id: string;
  state: PactState;
  provider_id?: string;
  settlement?: PactSettlement;
  review_ends_at?: string;
  attestation_uid?: string;
  attestation_url?: string;
  [key: string]: unknown;
}

export interface EvidenceInput {
  filename: string;
  /** Raw bytes or a string; the client base64-encodes it. Max 3 MB for the single-call upload. */
  content: Uint8Array | string;
  description?: string;
}

export interface Evidence {
  filename?: string;
  sha256?: string;
  [key: string]: unknown;
}

export interface TypedData {
  domain: Record<string, unknown>;
  types: Record<string, unknown>;
  primaryType: string;
  message: Record<string, unknown>;
}

export interface SignedTypedMessage {
  signature: string;
  message: Record<string, unknown>;
}

export interface AssertResult {
  review_ends_at: string;
  [key: string]: unknown;
}

interface PayoutCommon {
  account_holder: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
  /** ISO 4217 */
  currency: string;
}

export type PayoutDetailsInput =
  | (PayoutCommon & { method: "iban"; iban: string; bic?: string })
  | (PayoutCommon & { method: "us_bank"; routing_number: string; account_number: string; account_type: string })
  | (PayoutCommon & { method: "wise_email"; email: string })
  | (PayoutCommon & {
      method: "swift";
      swift_bic: string;
      account_number: string;
      bank_name: string;
      holder_address?: string;
      intermediary_bic?: string;
    })
  | (PayoutCommon & { method: "stablecoin"; settlement: SettlementKey; address: string });

export interface MaskedPayoutDetails {
  method: PayoutMethod;
  country: string;
  currency: string;
  last4: string;
  updated_at: string;
}

export interface PayoutDetailsResult {
  details: MaskedPayoutDetails | null;
}

export interface Me {
  human_verified?: boolean;
  pacts?: Array<Pick<Pact, "id" | "state"> & { provider_id?: string }>;
  [key: string]: unknown;
}
