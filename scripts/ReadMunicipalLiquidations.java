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
        boolean functional = args.length == 2 && args[1].equals("--functional");
        if (args.length != 1 && !functional) throw new IllegalArgumentException("Expected one CONPREL ACCDB path and optional --functional");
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

            if (functional) {
                readFunctional(db, municipalityCodes);
                return;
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

    private static void readFunctional(Database db, Map<BigDecimal, String> municipalityCodes) throws Exception {
        Map<String, String> labels = new TreeMap<>();
        for (Row row : db.getTable("tb_cuentasProgramas")) {
            String program = row.getString("cdfgr").strip();
            String label = row.getString("nombre").strip();
            if (program.matches("[0-9]{1,3}") && (label.isEmpty() || labels.putIfAbsent(program, label) != null)) {
                throw new IllegalStateException("Unexpected program label: " + program);
            }
        }

        Map<String, BigDecimal> amounts = new TreeMap<>();
        Set<String> seen = new HashSet<>();
        for (Row row : db.getTable("tb_funcional")) {
            BigDecimal id = row.getBigDecimal("id");
            String ine = municipalityCodes.get(id);
            if (ine == null || !id.equals(row.getBigDecimal("idente"))) continue;
            String chapter = row.getString("cdcta").strip();
            String program = row.getString("cdfgr").strip();
            // The Access table already supplies totals at every functional level.
            // Use economic chapters only, keeping each functional level independent.
            if (!chapter.matches("[1-9]") || program.matches("[0-9]{4}")) continue;
            BigDecimal amount = row.getBigDecimal("importe");
            String key = ine + ":" + program;
            if (!labels.containsKey(program) || amount == null || !seen.add(key + ":" + chapter)) {
                throw new IllegalStateException("Unexpected functional row: " + key + ":" + chapter);
            }
            amounts.merge(key, amount, BigDecimal::add);
        }
        labels.forEach((code, label) -> System.out.printf("C\t%s\t%s%n", code, label));
        amounts.forEach((key, amount) -> System.out.printf("M\t%s\t%s%n", key.replace(':', '\t'), cents(amount)));
    }

    private static String cents(BigDecimal amount) {
        return amount == null ? "" : Long.toString(amount.movePointRight(2).longValueExact());
    }
}
