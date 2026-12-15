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
`];

export async function migrateSchema(db: SqlConnection): Promise<void> {
  await inTransaction(db, async () => {
    const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
    if (version === undefined || version < 0 || version > MIGRATIONS.length) {
      throw new Error('Cette version d’Eier ne peut pas ouvrir le stockage local.');
    }
    for (let i = version; i < MIGRATIONS.length; i++) {
      await db.execAsync(MIGRATIONS[i]);
      await db.execAsync(`PRAGMA user_version = ${i + 1}`);
    }
  });
}
