// Exports Minecraft Java entity models to JSON by running the client jar's own model code.
//
// Java mob geometry is not shipped as data: every model is built in code by a
// createBodyLayer() method, collected in LayerDefinitions.createRoots(). This program calls
// that, bakes each requested layer into ModelParts and writes the parts' poses and textured
// quads, so the viewer draws exactly what the game draws.
//
// Run with the client jar and its libraries on the classpath (Java 25+):
//   java -cp "client.jar:libs/*" ExportModels.java list
//   java -cp "client.jar:libs/*" ExportModels.java export <spec.json> <out dir>
//
// spec.json maps an output name to the layer to bake, and optionally the model class whose
// setupAnim(), run with a default render state, gives the resting pose (the ender dragon lays
// out its neck and tail there):
//   { "ender_dragon": { "layer": "minecraft:ender_dragon#main",
//                       "model": "net.minecraft.client.model.monster.dragon.EnderDragonModel" } }

import com.google.common.reflect.TypeToken;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.PrintStream;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import net.minecraft.SharedConstants;
import net.minecraft.client.model.Model;
import net.minecraft.client.model.geom.LayerDefinitions;
import net.minecraft.client.model.geom.ModelLayerLocation;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.geom.builders.LayerDefinition;
import net.minecraft.client.model.geom.builders.MaterialDefinition;
import net.minecraft.server.Bootstrap;

public class ExportModels {
    public static void main(String[] args) throws Exception {
        if (args.length == 0) {
            usage();
            return;
        }
        // The game's bootstrap reroutes System.out through its logger; keep the plain stream.
        PrintStream out = System.out;
        SharedConstants.tryDetectVersion();
        Bootstrap.bootStrap();
        Map<String, LayerDefinition> layers = new TreeMap<>();
        for (Map.Entry<ModelLayerLocation, LayerDefinition> e : LayerDefinitions.createRoots().entrySet()) {
            layers.put(e.getKey().toString(), e.getValue());
        }
        switch (args[0]) {
            case "list" -> layers.keySet().forEach(out::println);
            case "export" -> {
                if (args.length != 3) {
                    usage();
                    System.exit(2);
                }
                export(layers, Path.of(args[1]), Path.of(args[2]), out);
            }
            default -> {
                usage();
                System.exit(2);
            }
        }
    }

    private static void usage() {
        System.err.println("usage: ExportModels list | export <spec.json> <out dir>");
    }

    private static void export(Map<String, LayerDefinition> layers, Path specPath, Path dir, PrintStream log) throws Exception {
        JsonObject spec = JsonParser.parseString(Files.readString(specPath)).getAsJsonObject();
        Files.createDirectories(dir);
        Gson gson = new GsonBuilder().disableHtmlEscaping().create();
        int failed = 0;
        for (String name : spec.keySet()) {
            JsonObject entry = spec.getAsJsonObject(name);
            String layerId = entry.get("layer").getAsString();
            LayerDefinition layer = layers.get(layerId);
            if (layer == null) {
                System.err.println("missing layer " + layerId + " for " + name);
                failed++;
                continue;
            }
            ModelPart root = layer.bakeRoot();
            if (entry.has("model")) {
                pose(root, entry.get("model").getAsString());
            }
            MaterialDefinition material = (MaterialDefinition) read(layer, "material");
            JsonObject model = new JsonObject();
            model.addProperty("w", (int) read(material, "xTexSize"));
            model.addProperty("h", (int) read(material, "yTexSize"));
            model.add("root", part("root", root));
            Files.writeString(dir.resolve(name + ".json"), gson.toJson(model));
        }
        log.println("models: " + (spec.size() - failed) + " exported, " + failed + " missing");
        if (failed > 0) System.exit(1);
    }

    /** Runs the model's setupAnim with a default render state: the pose the game shows at rest. */
    private static void pose(ModelPart root, String modelClass) throws Exception {
        Class<?> type = Class.forName(modelClass);
        @SuppressWarnings("unchecked")
        Model<Object> model = (Model<Object>) type.getConstructor(ModelPart.class).newInstance(root);
        // Model<S>: the render state class is the model's resolved type argument (or its bound).
        Class<?> stateType = TypeToken.of(type).resolveType(Model.class.getTypeParameters()[0]).getRawType();
        model.setupAnim(stateType.getConstructor().newInstance());
    }

    @SuppressWarnings("unchecked")
    private static JsonObject part(String name, ModelPart part) throws Exception {
        JsonObject json = new JsonObject();
        json.addProperty("name", name);
        json.add("pos", floats(part.x, part.y, part.z));
        json.add("rot", floats(part.xRot, part.yRot, part.zRot));
        json.add("scale", floats(part.xScale, part.yScale, part.zScale));
        // ModelPart.render: !visible skips the whole subtree, skipDraw only the part's own cubes.
        if (!part.visible) json.addProperty("hidden", true);
        JsonArray quads = new JsonArray();
        List<ModelPart.Cube> cubes = part.skipDraw ? List.of() : (List<ModelPart.Cube>) read(part, "cubes");
        for (ModelPart.Cube cube : cubes) {
            for (ModelPart.Polygon polygon : cube.polygons) {
                JsonArray quad = new JsonArray();
                for (ModelPart.Vertex v : polygon.vertices()) quad.add(floats(v.x(), v.y(), v.z(), v.u(), v.v()));
                quads.add(quad);
            }
        }
        if (!quads.isEmpty()) json.add("quads", quads);
        JsonArray children = new JsonArray();
        for (Map.Entry<String, ModelPart> child : new TreeMap<>((Map<String, ModelPart>) read(part, "children")).entrySet()) {
            children.add(part(child.getKey(), child.getValue()));
        }
        if (!children.isEmpty()) json.add("children", children);
        return json;
    }

    private static JsonArray floats(float... values) {
        JsonArray array = new JsonArray();
        for (float v : values) array.add(Math.round(v * 10000f) / 10000f);
        return array;
    }

    // ModelPart keeps its cubes and children in private fields with no getters. Reading them by
    // name on the concrete class only holds for the pinned client (fetch_assets.py VERSION); a new
    // pin must check that ModelPart still has fields named "cubes" and "children".
    private static Object read(Object owner, String field) throws ReflectiveOperationException {
        Field f = owner.getClass().getDeclaredField(field);
        f.setAccessible(true);
        return f.get(owner);
    }
}
