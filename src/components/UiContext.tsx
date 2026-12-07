import { createContext, useContext } from "react";
import type { Call, Pii, Settings } from "../data/types";
import type { SellerView } from "../data/metrics";

export interface Ui {
  openCalls: (title: string, calls: Call[], sub?: string) => void;
  openSellers: (title: string, sellers: SellerView[], sub?: string) => void;
  pii: Pii | null;
  canViewContacts: boolean;
  settings: Settings;
  sellerColumns: string[];
  toast: (m: string) => void;
}
export const UiCtx = createContext<Ui | null>(null);
export const useUi = () => {
  const v = useContext(UiCtx);
  if (!v) throw new Error("UiCtx missing");
  return v;
};
