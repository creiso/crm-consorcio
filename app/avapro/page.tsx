import { exigirPerfil } from "@/lib/auth";
import Avapro from "./Avapro";

export default async function Page() {
  await exigirPerfil("admin");
  return <Avapro />;
}
