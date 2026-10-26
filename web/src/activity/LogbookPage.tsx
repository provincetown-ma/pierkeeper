import { useSearchParams } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { PageShell } from "../ui/PageShell";
import { Logbook } from "./Logbook";
import { filtersToQuery, queryToFilters } from "./feedState";

export default function LogbookPage() {
  usePageTitle("Logbook");
  const [params, setParams] = useSearchParams();
  return (
    <PageShell title="Logbook" subtitle="Everything that happens in the municipality, as it happens." maxWidth="max-w-5xl">
      <Logbook heading={false} filters={queryToFilters(params)} onFiltersChange={(filters) => setParams(filtersToQuery(filters), { replace: true })} />
    </PageShell>
  );
}
