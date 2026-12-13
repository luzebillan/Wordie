import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsSlotProps } from '../shell/types';
import { formatSettingsError } from './constants';
import {
  invokeBatchMigrateOrphans,
  invokeDeleteTaxonomyTarget,
  invokeMigrateGlossaryDomain,
  invokeMigrateGlossaryField,
  invokeReorderTaxonomyFields,
  invokeRestoreDefaultTaxonomy,
  invokeUpsertTaxonomyField,
  type TaxonomyActionContext,
} from './taxonomyActions';
import {
  buildReorderedDomainItems,
  buildReorderedFieldItems,
  groupTaxonomyByDomain,
  type OrphanedTagItem,
  type TagMigrationMapping,
  type TaxonomyCountItem,
  type TaxonomyDeleteTarget,
  type TaxonomySortItem,
} from './taxonomyHelpers';

export type TaxonomyManagerProps = Pick<
  SettingsSlotProps,
  'client' | 'onReportResult' | 'onNotify'
>;

type RunMutation = (work: () => Promise<string | null>) => Promise<boolean>;

function useTaxonomyLoad(props: TaxonomyManagerProps) {
  const { client, onReportResult } = props;
  const [items, setItems] = useState<readonly TaxonomyCountItem[]>([]);
  const [orphans, setOrphans] = useState<readonly OrphanedTagItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const loadIntoState = useCallback(
    async (isCancelled: () => boolean): Promise<void> => {
      setLoading(true);
      const [countsRes, orphansRes] = await Promise.all([
        client.invoke('get-taxonomy-counts'),
        client.invoke('get-orphaned-glossary-tags'),
      ]);
      if (isCancelled()) return;
      onReportResult(countsRes);
      onReportResult(orphansRes);
      setLoading(false);
      if (countsRes.ok) setItems(countsRes.value);
      if (orphansRes.ok) setOrphans(orphansRes.value);
      if (!countsRes.ok) setErrorText(formatSettingsError(countsRes.error));
      else if (!orphansRes.ok) setErrorText(formatSettingsError(orphansRes.error));
      else setErrorText(null);
    },
    [client, onReportResult],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void loadIntoState(() => cancelled || !mountedRef.current);
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [loadIntoState]);

  const refresh = useCallback(async (): Promise<void> => {
    await loadIntoState(() => !mountedRef.current);
  }, [loadIntoState]);

  return { items, orphans, loading, errorText, setErrorText, mountedRef, refresh };
}

function createMigrationMutators(
  actionCtx: TaxonomyActionContext,
  setErrorText: (message: string | null) => void,
  runMutation: RunMutation,
) {
  const migrateDomain = (fromDomain: string, rawTarget: string): Promise<boolean> => {
    const toDomain = rawTarget.trim();
    if (toDomain.length === 0) {
      setErrorText('Target domain is required.');
      return Promise.resolve(false);
    }
    if (toDomain === fromDomain) {
      setErrorText('Target domain must differ from the source domain.');
      return Promise.resolve(false);
    }
    return runMutation(() => invokeMigrateGlossaryDomain(actionCtx, fromDomain, toDomain));
  };

  const migrateField = (
    domain: string,
    fromField: string,
    rawToField: string,
    rawTargetDomain: string,
  ): Promise<boolean> => {
    const [toField, targetDomain] = [rawToField.trim(), rawTargetDomain.trim()];
    if (toField.length === 0 || targetDomain.length === 0) {
      setErrorText('Target domain and target field are required.');
      return Promise.resolve(false);
    }
    if (targetDomain === domain && toField === fromField) {
      setErrorText('Target tag must differ from the source field.');
      return Promise.resolve(false);
    }
    return runMutation(() =>
      invokeMigrateGlossaryField(actionCtx, domain, fromField, toField, targetDomain),
    );
  };

  const applyOrphanMappings = (mappings: readonly TagMigrationMapping[]): Promise<boolean> =>
    runMutation(() => invokeBatchMigrateOrphans(actionCtx, mappings));

  return { migrateDomain, migrateField, applyOrphanMappings };
}

function createCrudMutators(
  actionCtx: TaxonomyActionContext,
  items: readonly TaxonomyCountItem[],
  groups: ReturnType<typeof groupTaxonomyByDomain>,
  setErrorText: (message: string | null) => void,
  runMutation: RunMutation,
  setDeleteTarget: (next: TaxonomyDeleteTarget | null) => void,
) {
  const addField = (rawDomain: string, rawField: string): Promise<boolean> => {
    const [domain, field] = [rawDomain.trim(), rawField.trim()];
    if (domain.length === 0 || field.length === 0) {
      setErrorText('Both domain and field are required.');
      return Promise.resolve(false);
    }
    return runMutation(() => invokeUpsertTaxonomyField(actionCtx, items, domain, field));
  };

  const applyReorder = (reordered: readonly TaxonomySortItem[] | null): void => {
    if (reordered !== null) {
      void runMutation(() => invokeReorderTaxonomyFields(actionCtx, reordered));
    }
  };

  const confirmDelete = (target: TaxonomyDeleteTarget | null): void => {
    if (target === null) return;
    void runMutation(async () => {
      const err = await invokeDeleteTaxonomyTarget(actionCtx, target);
      if (err === null && actionCtx.isMounted()) setDeleteTarget(null);
      return err;
    });
  };

  return {
    addField,
    moveDomain: (domainIndex: number, delta: -1 | 1): void => {
      applyReorder(buildReorderedDomainItems(groups, domainIndex, delta));
    },
    moveField: (domain: string, fieldIndex: number, delta: -1 | 1): void => {
      applyReorder(buildReorderedFieldItems(groups, domain, fieldIndex, delta));
    },
    confirmDelete,
  };
}

export function useTaxonomyManager(props: TaxonomyManagerProps) {
  const data = useTaxonomyLoad(props);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TaxonomyDeleteTarget | null>(null);
  const groups = groupTaxonomyByDomain(data.items);
  const actionCtx: TaxonomyActionContext = {
    client: props.client,
    onReportResult: props.onReportResult,
    onNotify: props.onNotify,
    isMounted: () => data.mountedRef.current,
  };
  const runMutation: RunMutation = async (work) => {
    if (busy) return false;
    setBusy(true);
    data.setErrorText(null);
    const error = await work();
    if (!data.mountedRef.current) return false;
    setBusy(false);
    if (error !== null) {
      data.setErrorText(error);
      return false;
    }
    await data.refresh();
    window.dispatchEvent(new Event('wordie:taxonomy-updated'));
    return true;
  };
  const crud = createCrudMutators(
    actionCtx,
    data.items,
    groups,
    data.setErrorText,
    runMutation,
    setDeleteTarget,
  );
  const migrations = createMigrationMutators(actionCtx, data.setErrorText, runMutation);
  return {
    items: data.items,
    orphans: data.orphans,
    groups,
    loading: data.loading,
    busy,
    errorText: data.errorText,
    setErrorText: data.setErrorText,
    deleteTarget,
    setDeleteTarget,
    refresh: data.refresh,
    restoreDefaults: (): Promise<boolean> =>
      runMutation(() => invokeRestoreDefaultTaxonomy(actionCtx)),
    addField: crud.addField,
    moveDomain: crud.moveDomain,
    moveField: crud.moveField,
    confirmDelete: () => {
      crud.confirmDelete(deleteTarget);
    },
    ...migrations,
  };
}
