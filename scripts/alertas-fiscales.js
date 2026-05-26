"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const alertas_fiscales_1 = require("../src/services/alertas-fiscales");
const db_1 = __importDefault(require("../src/db"));
async function main() {
    console.log('════ TUNGS Alertas Fiscales ════');
    try {
        await (0, alertas_fiscales_1.procesarAlertasFiscales)();
        console.log('════ Completado ════');
    }
    catch (err) {
        console.error('ERROR:', err.message);
        process.exit(1);
    }
    finally {
        await db_1.default.end();
    }
}
main();
