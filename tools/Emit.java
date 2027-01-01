import dev.oreslang.compiler.DirectTupleNativeAotV1;
import java.nio.file.*;
class Emit {
  public static void main(String[] args) throws Exception {
    Files.writeString(Path.of(args[1]), DirectTupleNativeAotV1.emitC(Files.readString(Path.of(args[0]))));
  }
}
