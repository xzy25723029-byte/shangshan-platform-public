import { useMock } from "./index";
import { supabase } from "./supabase";
import { demoWorkflow } from "../features/projects/demo";

export function innovationApi(user) {
  return async (operation, payload = {}) => {
    if (useMock) return demoWorkflow(user, operation, payload);
    const { data, error } = await supabase.rpc("innovation_workflow", { operation, payload });
    if (error) throw error;
    return data;
  };
}
