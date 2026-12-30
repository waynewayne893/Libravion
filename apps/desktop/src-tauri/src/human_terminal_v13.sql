-- Human shells have their own session identifiers. No provider thread,
-- command, output, credential, path, environment or PID is kept here.
CREATE TABLE human_terminal_runs (
    session INTEGER PRIMARY KEY,
    request TEXT NOT NULL UNIQUE CHECK(length(request)=32 AND request NOT GLOB '*[^0-9a-f]*'),
    project INTEGER NOT NULL REFERENCES projects(id) CHECK(project>0),
    bound INTEGER NOT NULL CHECK(bound>=0),
    boot TEXT NOT NULL CHECK(length(boot)=36
        AND substr(boot,9,1)||substr(boot,14,1)||substr(boot,19,1)||substr(boot,24,1)='----'
        AND length(replace(boot,'-',''))=32
        AND boot NOT GLOB '*[^0-9a-fA-F-]*'
        AND boot<>'00000000-0000-0000-0000-000000000000'),
    exit_code INTEGER CHECK(exit_code BETWEEN 0 AND 255),
    exit_signal INTEGER CHECK(exit_signal BETWEEN 1 AND 127),
    group_empty INTEGER CHECK(group_empty IN (0,1)),
    recovered_boot TEXT CHECK(length(recovered_boot)=36
        AND substr(recovered_boot,9,1)||substr(recovered_boot,14,1)||substr(recovered_boot,19,1)||substr(recovered_boot,24,1)='----'
        AND length(replace(recovered_boot,'-',''))=32
        AND recovered_boot NOT GLOB '*[^0-9a-fA-F-]*'
        AND recovered_boot<>'00000000-0000-0000-0000-000000000000' AND lower(boot)<>lower(recovered_boot)),
    CHECK(exit_code IS NULL OR exit_signal IS NULL),
    CHECK(group_empty IS NULL OR exit_code IS NOT NULL OR exit_signal IS NOT NULL)
) STRICT;
-- One outstanding terminal session per locked workspace.
CREATE UNIQUE INDEX human_terminal_pending ON human_terminal_runs((1))
    WHERE recovered_boot IS NULL;
