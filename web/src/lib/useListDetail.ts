import { useNavigate, useParams } from "react-router-dom";

/** Master-detail navigation for a list to detail CRUD page. Defines the open/close/return-to-list
 *  behavior ONCE so every CRUD page shares it. paramName is the route param (e.g. "slug" or "id"). */
export function useListDetail(listPath: string, paramName = "id") {
  const params = useParams();
  const nav = useNavigate();
  const key = params[paramName];
  return {
    key,
    isOpen: !!key,
    open: (k: string) => nav(`${listPath}/${k}`),
    returnToList: () => nav(listPath),
  };
}
