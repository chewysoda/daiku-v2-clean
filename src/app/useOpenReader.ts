import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { readerHref, rememberOpener } from "../lib/readerUrl";

/** Opens a source in the Reader panel, keeping the screen's other params and remembering what had focus. */
export function useOpenReader() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return useCallback(
    (assetId: string) => {
      rememberOpener(assetId);
      navigate(readerHref(pathname, search, assetId));
    },
    [navigate, pathname, search],
  );
}
