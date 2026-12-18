import { adoptLegacyStockStep } from './stockLegacy';
export type BindValue = string | number | null;

/** Surface SQLite commune à Expo et au moteur utilisé par les tests Node. */
export interface SqlConnection {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: BindValue[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: BindValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: BindValue[]): Promise<T[]>;
}

export async function inTransaction<T>(db: SqlConnection, work: () => Promise<T>): Promise<T> {
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    const result = await work();
    await db.execAsync('COMMIT');
    return result;
  } catch (error) {
    await db.execAsync('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export const MIGRATIONS = [`
  CREATE TABLE incubation_waves (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    j0 TEXT NOT NULL,
    species_id TEXT NOT NULL CHECK(length(species_id) > 0),
    days TEXT NOT NULL CHECK(json_valid(days) AND json_type(days) = 'object'),
    until_days TEXT CHECK(until_days IS NULL OR (json_valid(until_days) AND json_type(until_days) = 'object')),
    added_at TEXT NOT NULL,
    destination TEXT NOT NULL CHECK(destination IN ('local', 'calendar')),
    calendar_id TEXT,
    calendar_title TEXT,
    calendar_account TEXT,
    events TEXT NOT NULL CHECK(json_valid(events) AND json_type(events) = 'array'),
    notification_ids TEXT CHECK(notification_ids IS NULL OR (json_valid(notification_ids) AND json_type(notification_ids) = 'array')),
    reminder_hour INTEGER CHECK(reminder_hour BETWEEN 0 AND 23),
    reminder_minutes INTEGER CHECK(reminder_minutes BETWEEN 0 AND 1439),
    calendar_reminder_minutes INTEGER CHECK(calendar_reminder_minutes BETWEEN 0 AND 1439),
    sync_state TEXT NOT NULL CHECK(sync_state IN ('local', 'pending', 'synced', 'device', 'missing')),
    synced_at TEXT,
    restored INTEGER CHECK(restored = 1),
    exported_at TEXT,
    position INTEGER NOT NULL CHECK(position >= 0)
  );
  CREATE INDEX incubation_waves_history ON incubation_waves(j0 DESC, added_at DESC, position);
  CREATE TABLE app_settings (
    singleton INTEGER NOT NULL PRIMARY KEY CHECK(singleton = 1),
    calendar_destination TEXT CHECK(calendar_destination IS NULL OR (json_valid(calendar_destination) AND json_type(calendar_destination) = 'object')),
    species_id TEXT,
    reminder_minutes INTEGER CHECK(reminder_minutes BETWEEN 0 AND 1439),
    theme TEXT CHECK(theme IN ('system', 'light', 'dark')),
    keep_alive INTEGER CHECK(keep_alive IN (0, 1))
  );
  INSERT INTO app_settings(singleton) VALUES (1);
  CREATE TABLE app_metadata (
    singleton INTEGER NOT NULL PRIMARY KEY CHECK(singleton = 1),
    legacy_imported INTEGER NOT NULL DEFAULT 0 CHECK(legacy_imported IN (0, 1)),
    last_exit INTEGER CHECK(last_exit >= 0),
    last_backup TEXT
  );
  INSERT INTO app_metadata(singleton) VALUES (1);
  CREATE TABLE recovery_checkpoint (
    singleton INTEGER NOT NULL PRIMARY KEY CHECK(singleton = 1),
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot) AND json_type(snapshot) = 'object')
  );
  CREATE TABLE calendar_transfer_intents (
    wave_id TEXT NOT NULL CHECK(length(wave_id) > 0),
    stage TEXT NOT NULL CHECK(stage IN ('mirage1','mirage2','eclosoir','eclosion')),
    calendar_id TEXT NOT NULL CHECK(length(calendar_id) > 0),
    account TEXT NOT NULL,
    day TEXT NOT NULL,
    PRIMARY KEY (wave_id, stage)
  );
`, `
  ALTER TABLE incubation_waves ADD COLUMN initial_egg_count INTEGER
    CHECK(initial_egg_count IS NULL OR (typeof(initial_egg_count) = 'integer' AND initial_egg_count BETWEEN 1 AND 9007199254740991));
  CREATE TABLE wave_assessments (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    stage_key TEXT NOT NULL CHECK(stage_key IN ('mirage1','mirage2')),
    qualifying_count INTEGER NOT NULL CHECK(typeof(qualifying_count) = 'integer' AND qualifying_count BETWEEN 0 AND 9007199254740991),
    occurred_at TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(wave_id, stage_key)
  );
  CREATE TABLE egg_discard_events (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    stage_key TEXT NOT NULL CHECK(stage_key IN ('before_mirage1','mirage1','between_mirages','mirage2','after_mirage2','eclosoir','eclosion','other')),
    category_key TEXT NOT NULL CHECK(category_key IN ('unfertilized','embryonic_death','poor_development','damaged','contaminated','other')),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 9007199254740991),
    occurred_at TEXT NOT NULL,
    note TEXT CHECK(category_key <> 'other' OR (note IS NOT NULL AND length(trim(note)) > 0)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE wave_observations (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    stage_key TEXT CHECK(stage_key IN ('before_mirage1','mirage1','between_mirages','mirage2','after_mirage2','eclosoir','eclosion','other')),
    content TEXT NOT NULL CHECK(length(trim(content)) > 0),
    occurred_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX wave_assessments_history ON wave_assessments(wave_id, occurred_at, id);
  CREATE INDEX egg_discard_history ON egg_discard_events(wave_id, occurred_at, id);
  CREATE INDEX wave_observations_history ON wave_observations(wave_id, occurred_at, id);
`, `
  ALTER TABLE wave_assessments ADD COLUMN legacy_timing INTEGER NOT NULL DEFAULT 0 CHECK(legacy_timing IN (0,1));
  UPDATE wave_assessments SET legacy_timing = 1;
  CREATE TABLE egg_discard_events_v3 (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    stage_key TEXT NOT NULL CHECK(stage_key IN ('before_mirage1','mirage1','between_mirages','mirage2','after_mirage2','eclosoir','eclosion','other')),
    category_key TEXT NOT NULL CHECK(category_key IN ('unfertilized','unfertilized_confirmed','clear_undetermined','embryonic_death','poor_development','damaged','contaminated','other')),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 9007199254740991),
    occurred_at TEXT NOT NULL,
    note TEXT CHECK(category_key <> 'other' OR (note IS NOT NULL AND length(trim(note)) > 0)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    legacy_timing INTEGER NOT NULL DEFAULT 0 CHECK(legacy_timing IN (0,1)),
    qualified_discard_count INTEGER CHECK(qualified_discard_count IS NULL OR (
      stage_key IN ('mirage1','mirage2') AND typeof(qualified_discard_count) = 'integer' AND qualified_discard_count BETWEEN 0 AND quantity
      AND (category_key <> 'unfertilized_confirmed' OR qualified_discard_count = 0)
    ))
  );
  INSERT INTO egg_discard_events_v3 (id,wave_id,stage_key,category_key,quantity,occurred_at,note,created_at,updated_at,legacy_timing)
    SELECT id,wave_id,stage_key,category_key,quantity,occurred_at,note,created_at,updated_at,1 FROM egg_discard_events;
  DROP TABLE egg_discard_events;
  ALTER TABLE egg_discard_events_v3 RENAME TO egg_discard_events;
  CREATE INDEX egg_discard_history ON egg_discard_events(wave_id, occurred_at, id);
`, `
  ALTER TABLE egg_discard_events ADD COLUMN hatch_allocation TEXT CHECK(hatch_allocation IN ('before','inside','outside'));
  CREATE TABLE wave_hatch_transfers (
    wave_id TEXT NOT NULL PRIMARY KEY REFERENCES incubation_waves(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK(mode IN ('physical','same_equipment')),
    transferred_count INTEGER CHECK(transferred_count IS NULL OR (typeof(transferred_count) = 'integer' AND transferred_count BETWEEN 1 AND 9007199254740991)),
    occurred_at TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CHECK((mode = 'physical' AND transferred_count IS NOT NULL) OR (mode = 'same_equipment' AND transferred_count IS NULL))
  );
  CREATE TABLE wave_hatch_events (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    occurred_at TEXT NOT NULL,
    minute INTEGER CHECK(minute IS NULL OR (typeof(minute) = 'integer' AND minute BETWEEN 0 AND 1439)),
    hatched_alive_count INTEGER NOT NULL CHECK(typeof(hatched_alive_count) = 'integer' AND hatched_alive_count BETWEEN 0 AND 9007199254740991),
    hatched_dead_count INTEGER NOT NULL CHECK(typeof(hatched_dead_count) = 'integer' AND hatched_dead_count BETWEEN 0 AND 9007199254740991),
    after_transfer INTEGER NOT NULL CHECK(after_transfer IN (0,1)),
    note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CHECK(hatched_alive_count > 0 OR hatched_dead_count > 0)
  );
  CREATE TABLE wave_hatch_mortalities (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    occurred_at TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 9007199254740991),
    after_same_day_hatches INTEGER NOT NULL CHECK(after_same_day_hatches IN (0,1)),
    note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE wave_closures (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    wave_id TEXT NOT NULL REFERENCES incubation_waves(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position >= 0),
    actual_end TEXT NOT NULL, closed_at TEXT NOT NULL, reopened_at TEXT, reopen_note TEXT, note TEXT,
    completeness TEXT NOT NULL CHECK(completeness IN ('complete','incomplete')),
    zero_confirmed INTEGER NOT NULL CHECK(zero_confirmed IN (0,1)),
    non_hatched_known INTEGER NOT NULL CHECK(non_hatched_known IN (0,1)),
    CHECK((reopened_at IS NULL AND reopen_note IS NULL) OR (reopened_at IS NOT NULL AND reopen_note IS NOT NULL AND length(trim(reopen_note)) > 0)),
    UNIQUE(wave_id, position)
  );
  CREATE TABLE wave_closure_eggs (
    closure_id TEXT NOT NULL REFERENCES wave_closures(id) ON DELETE CASCADE,
    category_key TEXT NOT NULL CHECK(category_key IN ('unknown','embryonic_death','shell_death','other')),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 9007199254740991),
    note TEXT CHECK(category_key <> 'other' OR (note IS NOT NULL AND length(trim(note)) > 0)),
    PRIMARY KEY (closure_id, category_key)
  );
  CREATE INDEX wave_hatch_events_history ON wave_hatch_events(wave_id, occurred_at, minute, id);
  CREATE INDEX wave_hatch_mortality_history ON wave_hatch_mortalities(wave_id, occurred_at, id);
  CREATE UNIQUE INDEX wave_hatch_current ON wave_closures(wave_id) WHERE reopened_at IS NULL;
`, `
  -- M3R : bilan figé à chaque clôture et correction motivée de la fin réelle.
  -- Les clôtures M3 existantes gardent un bilan NULL : il n’est pas reconstruit.
  ALTER TABLE wave_closures ADD COLUMN snapshot TEXT CHECK(snapshot IS NULL OR length(snapshot) > 0);
  ALTER TABLE wave_closures ADD COLUMN end_correction TEXT CHECK(end_correction IS NULL OR length(end_correction) > 0);
  CREATE TRIGGER wave_closure_frozen BEFORE UPDATE OF snapshot, actual_end, closed_at, completeness, zero_confirmed, non_hatched_known, note ON wave_closures
  WHEN OLD.snapshot IS NOT NEW.snapshot OR OLD.actual_end IS NOT NEW.actual_end OR OLD.closed_at IS NOT NEW.closed_at
    OR OLD.completeness IS NOT NEW.completeness OR OLD.zero_confirmed IS NOT NEW.zero_confirmed
    OR OLD.non_hatched_known IS NOT NEW.non_hatched_known OR OLD.note IS NOT NEW.note
  BEGIN SELECT RAISE(ABORT, 'Le bilan d’une clôture ne peut pas être réécrit.'); END;
  CREATE TRIGGER wave_closure_eggs_frozen BEFORE UPDATE ON wave_closure_eggs
  BEGIN SELECT RAISE(ABORT, 'Le bilan d’une clôture ne peut pas être réécrit.'); END;
`, `
  -- M3R : M3 acceptait un mirage, ou un retrait rattaché aux mirages, daté après les premières
  -- éclosions sans transfert renseigné. Ces dates deviennent historiques (legacy_timing) au lieu
  -- d’être refusées ; dates, quantités et identifiants restent inchangés.
  UPDATE wave_assessments SET legacy_timing = 1 WHERE legacy_timing = 0
    AND occurred_at > (SELECT min(e.occurred_at) FROM wave_hatch_events e WHERE e.wave_id = wave_assessments.wave_id);
  UPDATE egg_discard_events SET legacy_timing = 1 WHERE legacy_timing = 0
    AND stage_key IN ('before_mirage1','mirage1','between_mirages','mirage2')
    AND occurred_at > (SELECT min(e.occurred_at) FROM wave_hatch_events e WHERE e.wave_id = egg_discard_events.wave_id);
`, `
  -- M5 : stock de poussins. La migration n’ajoute que des tables vides : aucune vague
  -- existante n’est convertie en stock et le stock reste « non initialisé ».
  ALTER TABLE app_metadata ADD COLUMN stock_activated_at TEXT;
  ALTER TABLE app_metadata ADD COLUMN stock_activation_day TEXT;
  ALTER TABLE app_metadata ADD COLUMN stock_replacing INTEGER NOT NULL DEFAULT 0 CHECK(stock_replacing IN (0,1));
  CREATE TABLE stock_lots (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    species_id TEXT NOT NULL CHECK(length(species_id) > 0),
    origin TEXT NOT NULL CHECK(origin IN ('incubation','purchase','donation','opening','other')),
    wave_id TEXT REFERENCES incubation_waves(id) ON DELETE RESTRICT,
    origin_date TEXT NOT NULL,
    hatch_date TEXT,
    label TEXT CHECK(label IS NULL OR length(trim(label)) > 0),
    note TEXT,
    created_at TEXT NOT NULL,
    archived_at TEXT,
    CHECK(origin <> 'incubation' OR wave_id IS NOT NULL),
    CHECK(wave_id IS NULL OR origin IN ('incubation','opening'))
  );
  CREATE UNIQUE INDEX stock_lot_production ON stock_lots(wave_id) WHERE origin = 'incubation';
  CREATE INDEX stock_lots_species ON stock_lots(species_id, origin_date);
  CREATE TABLE stock_inventories (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    species_id TEXT NOT NULL CHECK(length(species_id) > 0),
    lot_id TEXT REFERENCES stock_lots(id) ON DELETE RESTRICT,
    counted_on TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    theoretical INTEGER NOT NULL CHECK(typeof(theoretical) = 'integer' AND theoretical >= 0),
    observed INTEGER NOT NULL CHECK(typeof(observed) = 'integer' AND observed >= 0),
    note TEXT CHECK(observed = theoretical OR (note IS NOT NULL AND length(trim(note)) > 0))
  );
  CREATE TABLE stock_movements (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    seq INTEGER NOT NULL UNIQUE CHECK(typeof(seq) = 'integer' AND seq > 0),
    lot_id TEXT NOT NULL REFERENCES stock_lots(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('opening','production','purchase','donation_in','other_in','adjust_in',
      'sale','donation_out','mortality','transfer_out','other_out','adjust_out','production_adjust','correction')),
    direction INTEGER NOT NULL CHECK(direction IN (1,-1)),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 1000000),
    effective_date TEXT NOT NULL CHECK(effective_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    recorded_at TEXT NOT NULL,
    note TEXT,
    wave_id TEXT REFERENCES incubation_waves(id) ON DELETE RESTRICT,
    closure_id TEXT REFERENCES wave_closures(id) ON DELETE RESTRICT,
    corrects_id TEXT UNIQUE REFERENCES stock_movements(id) ON DELETE RESTRICT,
    inventory_id TEXT REFERENCES stock_inventories(id) ON DELETE RESTRICT,
    CHECK((type IN ('opening','production','purchase','donation_in','other_in','adjust_in') AND direction = 1)
      OR (type IN ('sale','donation_out','mortality','transfer_out','other_out','adjust_out') AND direction = -1)
      OR type IN ('production_adjust','correction')),
    CHECK(type NOT IN ('other_in','other_out','adjust_in','adjust_out','correction') OR (note IS NOT NULL AND length(trim(note)) > 0)),
    CHECK((type IN ('production','production_adjust')) = (closure_id IS NOT NULL)),
    CHECK((type = 'correction') = (corrects_id IS NOT NULL)),
    CHECK((type IN ('adjust_in','adjust_out')) = (inventory_id IS NOT NULL))
  );
  CREATE INDEX stock_movements_lot ON stock_movements(lot_id, effective_date, seq);
  CREATE INDEX stock_movements_journal ON stock_movements(effective_date, seq);
  CREATE INDEX stock_movements_inventory ON stock_movements(inventory_id) WHERE inventory_id IS NOT NULL;
  CREATE TABLE stock_production_links (
    wave_id TEXT NOT NULL PRIMARY KEY REFERENCES incubation_waves(id) ON DELETE CASCADE,
    lot_id TEXT REFERENCES stock_lots(id) ON DELETE RESTRICT,
    state TEXT NOT NULL CHECK(state IN ('integrated','pending','opening','historical','decision')),
    closure_id TEXT,
    quantity INTEGER CHECK(quantity IS NULL OR (typeof(quantity) = 'integer' AND quantity >= 0)),
    updated_at TEXT NOT NULL,
    CHECK((state IN ('integrated','pending')) = (quantity IS NOT NULL))
  );
  -- Le journal est la source de vérité : rien ne le modifie ni ne le supprime, sauf le
  -- remplacement intégral d’une restauration, dans sa propre transaction.
  CREATE TRIGGER stock_movement_frozen BEFORE UPDATE ON stock_movements
  BEGIN SELECT RAISE(ABORT, 'Un mouvement de stock validé ne peut pas être modifié. Enregistrez une correction.'); END;
  CREATE TRIGGER stock_movement_kept BEFORE DELETE ON stock_movements
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'Un mouvement de stock validé ne peut pas être supprimé. Enregistrez une correction.'); END;
  CREATE TRIGGER stock_inventory_frozen BEFORE UPDATE ON stock_inventories
  BEGIN SELECT RAISE(ABORT, 'Un inventaire enregistré ne peut pas être modifié.'); END;
  CREATE TRIGGER stock_inventory_kept BEFORE DELETE ON stock_inventories
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'Un inventaire enregistré ne peut pas être supprimé.'); END;
  CREATE TRIGGER stock_lot_kept BEFORE DELETE ON stock_lots
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'Un lot de stock ne peut pas être supprimé. Archivez-le.'); END;
`, `
  -- M5R : annulation explicite et historisée d’un inventaire erroné (le constat reste figé)
  -- et signalements des écritures M5 que les règles M5R refuseraient. Les mouvements,
  -- identifiants, dates et motifs existants ne sont jamais réécrits.
  CREATE TABLE stock_inventory_voids (
    inventory_id TEXT NOT NULL PRIMARY KEY REFERENCES stock_inventories(id) ON DELETE RESTRICT,
    voided_at TEXT NOT NULL,
    reason TEXT NOT NULL CHECK(length(trim(reason)) > 0)
  );
  CREATE TABLE stock_notices (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    kind TEXT NOT NULL CHECK(kind IN ('production_before_origin','movement_before_end','archived_with_stock','inventory_excess')),
    lot_id TEXT REFERENCES stock_lots(id) ON DELETE RESTRICT,
    movement_id TEXT REFERENCES stock_movements(id) ON DELETE RESTRICT,
    inventory_id TEXT REFERENCES stock_inventories(id) ON DELETE RESTRICT,
    detail TEXT,
    acknowledged_at TEXT,
    CHECK((kind = 'inventory_excess') = (inventory_id IS NOT NULL AND lot_id IS NULL)),
    CHECK((kind IN ('production_before_origin','movement_before_end')) = (movement_id IS NOT NULL))
  );
  CREATE TRIGGER stock_inventory_void_frozen BEFORE UPDATE ON stock_inventory_voids
  BEGIN SELECT RAISE(ABORT, 'L’annulation d’un inventaire ne peut pas être modifiée.'); END;
  CREATE TRIGGER stock_inventory_void_kept BEFORE DELETE ON stock_inventory_voids
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'L’annulation d’un inventaire ne peut pas être supprimée.'); END;
  CREATE TRIGGER stock_notice_frozen BEFORE UPDATE ON stock_notices
  WHEN OLD.acknowledged_at IS NOT NULL OR NEW.acknowledged_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind
    OR NEW.lot_id IS NOT OLD.lot_id OR NEW.movement_id IS NOT OLD.movement_id OR NEW.inventory_id IS NOT OLD.inventory_id OR NEW.detail IS NOT OLD.detail
  BEGIN SELECT RAISE(ABORT, 'Un signalement ne peut être que marqué comme vérifié.'); END;
  CREATE TRIGGER stock_notice_kept BEFORE DELETE ON stock_notices
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'Un signalement ne peut pas être supprimé.'); END;
`, `
  -- Version 9 (M5R, versionCode 23) : signalement « adjustment_date », un ajustement
  -- d’inventaire hérité daté autrement que son inventaire. SQLite ne modifie pas une
  -- contrainte CHECK : la table est reconstruite à l’identique, lignes conservées.
  CREATE TABLE stock_notices_v9 (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) > 0),
    kind TEXT NOT NULL CHECK(kind IN ('production_before_origin','movement_before_end','archived_with_stock','inventory_excess','adjustment_date')),
    lot_id TEXT REFERENCES stock_lots(id) ON DELETE RESTRICT,
    movement_id TEXT REFERENCES stock_movements(id) ON DELETE RESTRICT,
    inventory_id TEXT REFERENCES stock_inventories(id) ON DELETE RESTRICT,
    detail TEXT,
    acknowledged_at TEXT,
    CHECK((kind = 'inventory_excess') = (inventory_id IS NOT NULL AND lot_id IS NULL)),
    CHECK((kind IN ('production_before_origin','movement_before_end','adjustment_date')) = (movement_id IS NOT NULL)),
    CHECK(kind <> 'adjustment_date' OR (lot_id IS NOT NULL AND inventory_id IS NOT NULL))
  );
  INSERT INTO stock_notices_v9(id,kind,lot_id,movement_id,inventory_id,detail,acknowledged_at)
    SELECT id,kind,lot_id,movement_id,inventory_id,detail,acknowledged_at FROM stock_notices;
  DROP TRIGGER stock_notice_frozen;
  DROP TRIGGER stock_notice_kept;
  DROP TABLE stock_notices;
  ALTER TABLE stock_notices_v9 RENAME TO stock_notices;
  CREATE TRIGGER stock_notice_frozen BEFORE UPDATE ON stock_notices
  WHEN OLD.acknowledged_at IS NOT NULL OR NEW.acknowledged_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind
    OR NEW.lot_id IS NOT OLD.lot_id OR NEW.movement_id IS NOT OLD.movement_id OR NEW.inventory_id IS NOT OLD.inventory_id OR NEW.detail IS NOT OLD.detail
  BEGIN SELECT RAISE(ABORT, 'Un signalement ne peut être que marqué comme vérifié.'); END;
  CREATE TRIGGER stock_notice_kept BEFORE DELETE ON stock_notices
  WHEN (SELECT stock_replacing FROM app_metadata WHERE singleton = 1) = 0
  BEGIN SELECT RAISE(ABORT, 'Un signalement ne peut pas être supprimé.'); END;
`];

/** Étapes de reprise exécutées après le SQL d’une migration (clé : version atteinte). */
// La reprise d’un historique M5 a lieu à la version 9 seulement : c’est là que la table des
// signalements admet tous leurs types. Idempotente, elle complète aussi une base déjà
// migrée en 8 par le versionCode 22 (ajustements datés autrement que leur inventaire).
const AFTER_MIGRATION: Record<number, (db: SqlConnection) => Promise<void>> = { 9: adoptLegacyStockStep };

export async function migrateSchema(db: SqlConnection): Promise<void> {
  await inTransaction(db, async () => {
    const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
    if (version === undefined || version < 0 || version > MIGRATIONS.length) {
      throw new Error('Cette version d’Eier ne peut pas ouvrir le stockage local.');
    }
    for (let i = version; i < MIGRATIONS.length; i++) {
      await db.execAsync(MIGRATIONS[i]);
      // Étape en JavaScript dans la même transaction que le DDL de la migration.
      await AFTER_MIGRATION[i + 1]?.(db);
      await db.execAsync(`PRAGMA user_version = ${i + 1}`);
    }
  });
}
