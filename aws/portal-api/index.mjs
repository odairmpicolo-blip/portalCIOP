import serverlessExpress from "@vendia/serverless-express";
import { app } from "./backend/src/index.js";
import { coletarAgora } from "./backend/src/routes/performance-horas.js";

const http = serverlessExpress({ app });

/* Evento agendado (EventBridge) = coleta da pontualidade em tempo real; o resto é API HTTP. */
export const handler = async (event, context) => {
  if (event && event.source === "aws.events") {
    const r = await coletarAgora();
    return { ok: true, ...r };
  }
  return http(event, context);
};
