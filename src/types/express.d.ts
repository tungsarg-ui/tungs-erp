declare global {
  namespace Express {
    interface Request {
      user: {
        id: number;
        nombre: string;
        email: string;
        rol: 'directivo' | 'vendedor' | 'tesoreria' | 'administrativo' | 'deposito' | 'contador' | 'repartidor' | 'marketing';
      };
    }
  }
}
export {};
