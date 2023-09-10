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
dotenv.config();

app.use(
  cors({
    origin: "*",
    methods: "*",
    allowedHeaders: "*",
  })
);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: "*",
  },
});

const redisClient = await redis.createClient({
  url: `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`,
});

server.listen(8080, () => {
  console.log(`Server is listening at ${server.address().port}`);
});

app.get("/", (req, res) => {
  res.send("Hello World!");
});

async function dbConnect() {
  return await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  });
}

async function excuteDriverDataQuery(driverId) {
  const mysqlClient = await dbConnect();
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

  return results;
}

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
    const results = await excuteDriverDataQuery(driverId);

    if (results.length > 0) {
      return results[0];
    } else {
      return null;
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

function maxPointsCount(hours, bySeconds) {
  return (hours * 60 * 60) / bySeconds;
}

async function locationUpdatedHandler(data, driverId, role) {
  if (role !== "driver") {
    console.log("Admin Unauthorized to emit driver-location-updated.");
    socket.disconnect();
    return;
  }

  console.log("Driver: ", driverId, data, Date.now());

  redisClient
    .connect()
    .then(() => console.log("Connected to Redis."))
    .catch((error) => {
      console.log(error);
    });

  let driverData = null;
  const driverCachedData = await redisClient.get(`driver-${driverId}`);
  if (!driverCachedData) {
    const driver = await getDriverData(driverId);
    if (!driver) {
      throw new Error("Driver not found.");
    }
    driverData = driver;
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60, // 15 minutes
      JSON.stringify(driver)
    );
  } else {
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60, // 15 minutes
      typeof driverCachedData === "string"
        ? driverCachedData
        : JSON.stringify(driverCachedData)
    );
  }

  driverData = driverData || JSON.parse(driverCachedData);

  if (
    (await redisClient.lRange(`points-driver-${driverId}`, 0, -1)).length >=
    maxPointsCount(3, 10)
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
  await redisClient.expire(`points-driver-${driverId}`, 3 * 60 * 60); // 3 hours

  const response = { ...driverData };
  console.log("response before", response);
  response.points = (
    await redisClient.lRange(`points-driver-${driverId}`, 0, -1)
  ).map((item) => {
    console.log("item", item);
    return JSON.parse(item);
  });

  console.log("response after", response);

  redisClient
    .quit()
    .then(() => console.log("Disconnected from Redis."))
    .catch((error) => {
      console.log(error);
    });

  io.emit(`admin-driver-location-updated-${driverId}`, response);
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

    socket.on("driver-location-updated", async (data) =>
      locationUpdatedHandler(data, user.id, role)
    );
  } catch (error) {
    console.error("Error:", error);
  }

  socket.on("disconnect", () => {
    console.log(`Socket ${socket.id} disconnected.`);
  });
});
