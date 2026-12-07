import type { Filters, SellerIndex, SellerView } from "../data/metrics";
import type { Call, Meta, SellerRow, Settings } from "../data/types";

export interface TabProps {
  /** Calls in metrics after all filters (excluded calls removed). */
  calls: Call[];
  /** Every stored call, excluded ones included (for Data quality). */
  allCalls: Call[];
  /** Seller list after the list-attribute filter. */
  sellers: SellerRow[];
  /** Sellers joined to the filtered calls. */
  views: SellerView[];
  hasList: boolean;
  idx: SellerIndex;
  meta: Meta;
  filters: Filters;
  settings: Settings;
}
