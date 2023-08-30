import express from "express";
import redis from "redis";
import http from "http";
import fetch from "node-fetch";
import mysql from "mysql2/promise";
import dotenv from "dotenv";
import cors from "cors";
import { Server } from "socket.io";

const app = express();
const server = http.createServer(app);

const corsOptions = {
  origin: "*",
  methods: "*",
  allowedHeaders: "*",
};

app.use(cors(corsOptions));

app.get("/", (req, res) => {
  res.send("Hello World!");
});

dotenv.config();
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: "*",
  },
});

const redisClient = await redis.createClient({
  url: `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`,
});

redisClient.on("error", (err) => console.log("Redis Client Error", err));

server.listen(8080, () => {
  const address = server.address();
  const host = address.address;
  const port = address.port;
  const fullUrl = `http://${host}:${port}`;

  console.log(`Server is listening at ${fullUrl}`);
});

async function verifyToken(token) {
  try {
    const response = await fetch(`${process.env.APP_DOMAIN}/api/getAuth`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    return await response.json();
  } catch (error) {
    console.error("Error:", error);
  }
}

async function getDriverData(driverId) {
  try {
    const mysqlClient = await mysql.createConnection({
      host: process.env.DB_HOST,
      user: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
    });

    console.log("Connected to MySQL.");

    const query = `SELECT
    drivers.id,
    drivers.name,
    drivers.phone,
    drivers.email,
    COUNT(driver_orders.order_id) AS orders_count
  FROM
    drivers
  LEFT JOIN
    driver_orders ON drivers.id = driver_orders.driver_id
  WHERE
    drivers.id = ?
  GROUP BY
    drivers.id`;

    const [results] = await mysqlClient.execute(query, [driverId]);
    mysqlClient.end();

    console.log("Disconnected from MySQL after query.");

    if (results.length > 0) {
      return results[0];
    } else {
      return null;
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

io.on("connection", async (socket) => {
  console.log(`Socket ${socket.id} connected.`);

  try {
    const authToken = socket.handshake.headers.authorization;

    const { user, role } = await verifyToken(authToken);

    if (!authToken || !user || ["admin", "driver"].indexOf(role) === -1) {
      console.log("Unauthorized.");
      socket.disconnect();
      return;
    }

    const driverId = user.id;

    socket.on("driver-location-updated", async (data) => {
      console.log(data);
      if (role !== "driver") {
        console.log("Admin Unauthorized to emit driver-location-updated.");
        socket.disconnect();
        return;
      }

      await redisClient.connect();
      console.log("Connected to Redis.");

      let driverData = null;
      const driverCachedData = await redisClient.get(`driver-${driverId}`);
      if (!driverCachedData) {
        const driver = await getDriverData(driverId);
        if (!driver) {
          throw new Error("Driver not found.");
        }
        driverData = driver;
        await redisClient.set(`driver-${driverId}`, JSON.stringify(driver));
      }

      driverData = driverData || JSON.parse(driverCachedData);

      if (
        (await redisClient.lRange(`points-driver-${driverId}`, 0, -1)).length >=
        60
      ) {
        await redisClient.rPop(`points-driver-${driverId}`);
      }

      await redisClient.rPush(
        `points-driver-${driverId}`,
        JSON.stringify({
          lat: data.lat,
          lng: data.lng,
          timestamp: Date.now(),
        })
      );

      const response = { ...driverData };
      response.points = (
        await redisClient.lRange(`points-driver-${driverId}`, 0, -1)
      ).map((item) => JSON.parse(item));

      await redisClient.disconnect();
      console.log("Disconnected from Redis.");

      io.emit(`admin-driver-location-updated-${driverId}`, response);
    });
  } catch (error) {
    console.error("Error:", error);
  }

  socket.on("disconnect", () => {
    console.log(`Socket ${socket.id} disconnected.`);
  });
});
