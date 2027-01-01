-- Reverte 0068. Rodar com a credencial DONA do banco, depois de voltar o servidor à versão anterior. Apaga os lugares salvos.
-- Os comentários já escritos ficam na avaliação (a coluna é da 0029), de novo sem poder ser apagados.
BEGIN;
DROP TRIGGER IF EXISTS accounts_purge_saved_places_and_comments ON accounts;
DROP FUNCTION IF EXISTS accounts_purge_saved_places_and_comments();
DROP TABLE IF EXISTS passenger_saved_places;
DROP TRIGGER IF EXISTS trip_ratings_no_update_delete ON trip_ratings;
CREATE TRIGGER trip_ratings_no_update_delete BEFORE UPDATE OR DELETE ON trip_ratings
    FOR EACH ROW EXECUTE FUNCTION append_only_block_mutation();
DROP FUNCTION IF EXISTS trip_ratings_only_erase_comment();
DELETE FROM schema_migrations WHERE id = '0068_create_saved_places.sql';
COMMIT;
