import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:3001";

export const options = {
  stages: [
    { duration: "20s", target: 10 },
    { duration: "30s", target: 10 },

    { duration: "20s", target: 50 },
    { duration: "30s", target: 50 },

    { duration: "20s", target: 100 },
    { duration: "30s", target: 100 },

    { duration: "30s", target: 0 }
  ],

  thresholds: {
    http_req_duration: ["p(95)<500", "p(99)<1000"],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"]
  }
};

export default function () {
  const response = http.get(`${BASE_URL}/api/productos`);

  check(response, {
    "Estado HTTP 200": (r) => r.status === 200,

    "Respuesta JSON válida": (r) => {
      try {
        return Array.isArray(r.json());
      } catch {
        return false;
      }
    },

    "Catálogo contiene productos": (r) => {
      try {
        return r.json().length > 0;
      } catch {
        return false;
      }
    },

    "Tiempo inferior a 500 ms": (r) => r.timings.duration < 500
  });

  sleep(1);
}
