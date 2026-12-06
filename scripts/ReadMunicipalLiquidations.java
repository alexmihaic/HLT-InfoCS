import com.healthmarketscience.jackcess.Database;
import com.healthmarketscience.jackcess.DatabaseBuilder;
import com.healthmarketscience.jackcess.Row;
import java.io.File;
import java.math.BigDecimal;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

// Offline reader. Run with Jackcess on the classpath and an extracted CONPREL ACCDB.
class ReadMunicipalLiquidations {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Expected one CONPREL ACCDB path");
        try (Database db = new DatabaseBuilder(new File(args[0])).setReadOnly(true).open()) {
            Map<BigDecimal, String> municipalityCodes = new HashMap<>();
            Map<String, BigDecimal> entities = new TreeMap<>();
            for (Row row : db.getTable("tb_inventario")) {
                String principal = row.getString("codbdgel").strip();
                if (!principal.matches("12[0-9]{3}AA000") || !principal.equals(row.getString("codente").strip())) continue;
                BigDecimal id = row.getBigDecimal("id");
                String ine = principal.substring(0, 5);
                if (!id.equals(row.getBigDecimal("idente")) || !"C".equals(row.getString("estado").strip())
                        || municipalityCodes.putIfAbsent(id, ine) != null || entities.putIfAbsent(ine, id) != null) {
                    throw new IllegalStateException("Unexpected inventory entry: " + principal);
                }
            }

            Map<String, BigDecimal> totalChapters = new HashMap<>();
            Map<String, BigDecimal> totalArticles = new HashMap<>();
            Set<String> seen = new HashSet<>();
            for (Row row : db.getTable("tb_economica")) {
                BigDecimal id = row.getBigDecimal("id");
                String ine = municipalityCodes.get(id);
                if (ine == null || !id.equals(row.getBigDecimal("idente"))) continue;
                String account = row.getString("cdcta").strip();
                if (!account.matches("[1-9][0-9]?")) continue;
                String side = row.getString("tipreig").strip();
                BigDecimal amount = row.getBigDecimal("importer");
                String key = ine + ":" + side;
                if ((!side.equals("I") && !side.equals("G")) || amount == null || !seen.add(key + ":" + account)) {
                    throw new IllegalStateException("Unexpected financial row: " + key + ":" + account);
                }
                (account.length() == 1 ? totalChapters : totalArticles).merge(key, amount, BigDecimal::add);
            }

            for (Map.Entry<String, BigDecimal> entry : totalChapters.entrySet()) {
                BigDecimal articleTotal = totalArticles.get(entry.getKey());
                if (articleTotal == null || articleTotal.compareTo(entry.getValue()) != 0) {
                    throw new IllegalStateException("Chapters and articles differ for " + entry.getKey());
                }
            }
            if (!totalArticles.keySet().equals(totalChapters.keySet())) {
                throw new IllegalStateException("Missing chapter totals");
            }

            for (String ine : entities.keySet()) {
                System.out.printf("%s\t%s\t%s%n", ine, cents(totalChapters.get(ine + ":I")), cents(totalChapters.get(ine + ":G")));
            }
        }
    }

    private static String cents(BigDecimal amount) {
        return amount == null ? "" : Long.toString(amount.movePointRight(2).longValueExact());
    }
}
