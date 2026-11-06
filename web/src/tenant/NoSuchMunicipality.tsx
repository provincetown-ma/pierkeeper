import { usePageTitle } from "../usePageTitle";
import { ContextLink } from "./ContextLink";

// The page for an address whose first segment is not a town: harbormaster.boats/nowhere.
// The root is outside this page's router base, so the link is a ContextLink.
export function NoSuchMunicipality({ slug }: { slug: string }) {
  usePageTitle("No such municipality");
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-xl font-semibold text-slate-800">No such municipality</h1>
      <p className="mt-2 text-sm text-slate-500">
        There is no town at <code>/{slug}</code> on HarborMaster.
      </p>
      <ContextLink href="/" className="mt-6 inline-block underline">
        Go to the HarborMaster home page
      </ContextLink>
    </main>
  );
}
