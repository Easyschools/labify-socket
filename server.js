import express from "express";
import redis from "redis";
import http from "http";
import fetch from "node-fetch";
import mysql from "mysql2/promise";
import dotenv from "dotenv";
import cors from "cors";
import { Server } from "socket.io";
import bodyParser from "body-parser";

dotenv.config();

const app = express();
app.use(bodyParser.json());
const server = http.createServer(app);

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

let redisClient;

(async () => {
  redisClient = redis.createClient({
    url: `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`,
  });

  redisClient.on("error", (error) => console.error(`Redis Error : ${error}`));

  await redisClient.connect();
  console.log(`Connected to Redis//${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`);
})();

server.listen(process.env.PORT || 3000, () => {
  console.log(`Server is listening at port ${server.address().port}`);
});

app.get("/", (req, res) => {
  res.send("Hello World!");
});

// ─── DB ────────────────────────────────────────────────────────────────────────

async function dbConnect() {
  return await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  });
}

// ─── Queries ───────────────────────────────────────────────────────────────────

async function excuteDriverDataQuery(driverId) {
  const mysqlClient = await dbConnect();
  console.log("Connected to MySQL.");

  const query = `
    SELECT drivers.id, drivers.name, drivers.phone, drivers.email,
           COUNT(driver_orders.order_id) AS orders_count
    FROM drivers
    LEFT JOIN driver_orders ON drivers.id = driver_orders.driver_id
    WHERE drivers.id = ?
    GROUP BY drivers.id
  `;

  const [results] = await mysqlClient.execute(query, [driverId]);
  await mysqlClient.end();
  console.log("Disconnected from MySQL after query.");

  return results;
}

async function getAssignedDrivers(activeIds) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const resolvedIds = await activeIds;

    const excludeClause =
      resolvedIds.length > 0
        ? ` drivers.id not in (${resolvedIds.map(() => "?").join(",")}) and`
        : ``;

    const query =
      `SELECT id, name, phone, email,
        (SELECT count(*) FROM orders
         INNER JOIN driver_orders ON orders.id = driver_orders.order_id
         WHERE drivers.id = driver_orders.driver_id) AS orders_count
       FROM drivers
       WHERE` +
      excludeClause +
      ` EXISTS (
          SELECT * FROM orders
          INNER JOIN driver_orders ON orders.id = driver_orders.order_id
          WHERE drivers.id = driver_orders.driver_id
            AND date(driver_orders.created_at) = ?
            AND (
              order_status = ?
              OR (
                order_status = ?
                AND NOT EXISTS (
                  SELECT * FROM order_statuses
                  WHERE orders.id = order_statuses.order_id
                    AND order_statuses.type = ?
                )
              )
            )
        )`;

    const dateOfToday = new Date().toISOString().split("T")[0];
    const params = [
      ...resolvedIds,
      dateOfToday,
      "pending",
      "arrived",
      "delivery",
    ];

    const [results] = await mysqlClient.execute(query, params);
    await mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    return results.length > 0 ? results : [];
  } catch (error) {
    console.error("getAssignedDrivers Error:", error);
    return [];
  }
}

async function getIdleDrivers(activeIds, assignedIds) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const excludedIds = [...activeIds, ...assignedIds];

    const query =
      `SELECT id, name, phone, email,
        (SELECT count(*) FROM orders
         INNER JOIN driver_orders ON orders.id = driver_orders.order_id
         WHERE drivers.id = driver_orders.driver_id) AS orders_count
       FROM drivers` +
      (excludedIds.length > 0
        ? ` WHERE drivers.id NOT IN (${excludedIds.map(() => "?").join(",")});`
        : `;`);

    const [results] = await mysqlClient.execute(query, excludedIds);
    await mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    return results.length > 0 ? results : [];
  } catch (error) {
    console.error("getIdleDrivers Error:", error);
    return [];
  }
}

async function getUnassignedOrders() {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const query = `
      SELECT
        orders.*,
        deliveries.*,
        pickups.*,
        address_company_delivery.id AS address_company_delivery_id,
        address_company_delivery.name AS address_company_delivery_name,
        address_company_delivery.address AS address_company_delivery,
        address_doctor_delivery.id AS address_doctor_delivery_id,
        address_doctor_delivery.name AS address_doctor_delivery_name,
        address_doctor_delivery.address AS address_doctor_delivery,
        address_company_pickup.id AS address_company_pickup_id,
        address_company_pickup.name AS address_company_pickup_name,
        address_company_pickup.address AS address_company_pickup,
        address_doctor_pickup.id AS address_doctor_pickup_id,
        address_doctor_pickup.name AS address_doctor_pickup_name,
        address_doctor_pickup.address AS address_doctor_pickup
      FROM orders
      LEFT JOIN deliveries ON deliveries.order_id = orders.id
      LEFT JOIN pickups ON pickups.order_id = orders.id
      LEFT JOIN address_companies AS address_company_delivery ON address_company_delivery.id = deliveries.address_company_id
      LEFT JOIN address_doctors AS address_doctor_delivery ON address_doctor_delivery.id = deliveries.address_doctor_id
      LEFT JOIN address_companies AS address_company_pickup ON address_company_pickup.id = pickups.address_company_id
      LEFT JOIN address_doctors AS address_doctor_pickup ON address_doctor_pickup.id = pickups.address_doctor_id
      WHERE order_status = ?
        AND NOT EXISTS (SELECT 1 FROM driver_orders WHERE driver_orders.order_id = orders.id)
      ORDER BY orders.id DESC
    `;

    let [results] = await mysqlClient.execute(query, ["pending"]);
    await mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    if (results.length > 0) {
      results = results.map((order) => ({
        order_id: order.id,
        user_id: order.user_id,
        order_code: order.order_code,
        status_type: order.order_status,
        service: order.service_type,
        order_type: order.order_type,
        pickup_address_name: order[`address_${order.pickup}_pickup_name`],
        pickup_address: order[`address_${order.pickup}_pickup`],
        delivery_address_name: order[`address_${order.delivery}_delivery_name`],
        delivery_address: order[`address_${order.delivery}_delivery`],
      }));
      return results;
    } else {
      return [];
    }
  } catch (error) {
    console.error("getUnassignedOrders Error:", error);
    return [];
  }
}

async function getOrderDetialsData(orderId) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.", orderId);

    const query = `
      SELECT
        orders.*,
        orders.id AS id_order,
        deliveries.*,
        pickups.*,
        order_statuses.*,
        address_company_delivery.id AS address_company_delivery_id,
        address_company_delivery.name AS address_company_delivery_name,
        address_company_delivery.address AS address_company_delivery,
        address_doctor_delivery.id AS address_doctor_delivery_id,
        address_doctor_delivery.name AS address_doctor_delivery_name,
        address_doctor_delivery.address AS address_doctor_delivery,
        address_company_pickup.id AS address_company_pickup_id,
        address_company_pickup.name AS address_company_pickup_name,
        address_company_pickup.address AS address_company_pickup,
        address_doctor_pickup.id AS address_doctor_pickup_id,
        address_doctor_pickup.name AS address_doctor_pickup_name,
        address_doctor_pickup.address AS address_doctor_pickup
      FROM orders
      LEFT JOIN deliveries ON deliveries.order_id = orders.id
      LEFT JOIN pickups ON pickups.order_id = orders.id
      LEFT JOIN (
        SELECT order_id, MAX(created_at) AS latest_created_at
        FROM order_statuses
        GROUP BY order_id
      ) AS order_statuses_max ON order_statuses_max.order_id = orders.id
      LEFT JOIN order_statuses ON order_statuses.order_id = orders.id
        AND order_statuses.created_at = order_statuses_max.latest_created_at
      LEFT JOIN address_companies AS address_company_delivery ON address_company_delivery.id = deliveries.address_company_id
      LEFT JOIN address_doctors AS address_doctor_delivery ON address_doctor_delivery.id = deliveries.address_doctor_id
      LEFT JOIN address_companies AS address_company_pickup ON address_company_pickup.id = pickups.address_company_id
      LEFT JOIN address_doctors AS address_doctor_pickup ON address_doctor_pickup.id = pickups.address_doctor_id
      WHERE orders.id = ?
        AND orders.order_status IN ('pending', 'pickedup', 'deliveried')
      ORDER BY orders.id DESC
    `;

    const [rows] = await mysqlClient.execute(query, [orderId]);
    await mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    if (rows.length > 0) {
      const row = rows[0];
      return {
        order_id: row.id_order,
        user_id: row.user_id,
        order_code: row.order_code,
        status_type: row.order_status,
        service: row.service_type,
        order_type: row.order_type,
        pickup_address_name: row[`address_${row.pickup}_pickup_name`],
        pickup_address: row[`address_${row.pickup}_pickup`],
        delivery_address_name: row[`address_${row.delivery}_delivery_name`],
        delivery_address: row[`address_${row.delivery}_delivery`],
        order_status_last: row.status,
        driver_id: row.driver_id ?? null,
      };
    } else {
      return [];
    }
  } catch (error) {
    console.error("getOrderDetialsData Error:", error);
    return [];
  }
}

// ─── Auth ──────────────────────────────────────────────────────────────────────

async function verifyToken(token) {
  try {
    const response = await fetch(`${process.env.APP_DOMAIN}/api/getAuth`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      console.error("verifyToken: bad response status", response.status);
      return null;
    }

    const data = await response.json();
    return data; // expected shape: { user, role }
  } catch (error) {
    console.error("verifyToken Error:", error);
    return null;
  }
}

// ─── Driver helpers ────────────────────────────────────────────────────────────

async function getDriverData(driverId) {
  try {
    const results = await excuteDriverDataQuery(driverId);
    return results.length > 0 ? results[0] : null;
  } catch (error) {
    console.error("getDriverData Error:", error);
    return null;
  }
}

function maxPointsCount(minutes, bySeconds) {
  return (minutes * 60) / bySeconds;
}

async function getActiveIds() {
  const pattern = "driver-*";
  const matchingKeys = await redisClient.keys(pattern);
  return matchingKeys.map((key) => key.replace("driver-", ""));
}

function getAssignedIds(results) {
  return (results || []).map((result) => result.id);
}

// ─── Active drivers with location ─────────────────────────────────────────────

async function getActiveDriversDataWithCurrentLocation(activeIds, role, user) {
  try {
    if (role === "admin") {
      console.log("getActiveDriversDataWithCurrentLocation admin");
      const promises = activeIds.map(async (id) => {
        const [driverRaw, lastPointRaw] = await Promise.all([
          redisClient.get(`driver-${id}`),
          redisClient.lRange(`points-driver-${id}`, -1, -1),
        ]);

        if (!driverRaw) return null;

        const driver = JSON.parse(driverRaw);
        const lastPoint =
          lastPointRaw && lastPointRaw[0] ? JSON.parse(lastPointRaw[0]) : null;

        driver.current_location = lastPoint;
        return driver;
      });

      const results = await Promise.all(promises);
      return results.filter(Boolean);

    } else if (role === "company") {
      console.log("getActiveDriversDataWithCurrentLocation company", activeIds);

      const mysqlClient = await dbConnect();

      const promises = activeIds.map(async (id) => {
        const [driverRaw, lastPointRaw] = await Promise.all([
          redisClient.get(`driver-${id}`),
          redisClient.lRange(`points-driver-${id}`, -1, -1),
        ]);

        if (!driverRaw) return null;

        const driver = JSON.parse(driverRaw);
        const lastPoint =
          lastPointRaw && lastPointRaw[0] ? JSON.parse(lastPointRaw[0]) : null;

        driver.current_location = lastPoint;

        const [orders] = await mysqlClient.query(
          `SELECT orders.*, drivers.*
           FROM orders
           LEFT JOIN drivers ON orders.driver_id = drivers.id
           WHERE orders.user_id = ?
             AND orders.order_status NOT IN ('cancelled', 'deliveried')
             AND drivers.id = ?`,
          [user.id, id]
        );

        console.log("company orders for driver", id, orders);

        if (orders && orders.length > 0) {
          return driver;
        }

        return null;
      });

      const results = await Promise.all(promises);
      await mysqlClient.end();
      return results.filter((d) => d !== null);
    }

    return [];
  } catch (error) {
    console.error("getActiveDriversDataWithCurrentLocation Error:", error);
    return [];
  }
}

// ─── Drivers state ─────────────────────────────────────────────────────────────

async function getDriversStates(role, user) {
  try {
    const activeIds = await getActiveIds();
    const [activeDrivers, assignedDrivers] = await Promise.all([
      getActiveDriversDataWithCurrentLocation(activeIds, role, user),
      getAssignedDrivers(activeIds),
    ]);
    const idleDrivers = await getIdleDrivers(
      activeIds,
      getAssignedIds(assignedDrivers)
    );

    console.log("getDriversStates activeDrivers", activeDrivers);

    return {
      active_data: activeDrivers || [],
      assigned_data: assignedDrivers || [],
      idle_data: idleDrivers || [],
      active_count: activeDrivers ? activeDrivers.length : 0,
      assigned_count: assignedDrivers ? assignedDrivers.length : 0,
      idle_count: idleDrivers ? idleDrivers.length : 0,
      message: "Drivers listed successfully",
    };
  } catch (error) {
    console.error("getDriversStates Error:", error);
    return {
      active_data: [],
      assigned_data: [],
      idle_data: [],
      active_count: 0,
      assigned_count: 0,
      idle_count: 0,
      message: "Error fetching driver states",
    };
  }
}

// ─── Location update handler ───────────────────────────────────────────────────

async function locationUpdatedHandler(socket, data, driverId, role, user) {
  if (role !== "driver") {
    console.log("Unauthorized role tried to emit driver-location-updated.");
    socket.disconnect();
    return;
  }

  console.log("Driver location update:", driverId, data, Date.now());

  let driverData = null;
  const driverCachedData = await redisClient.get(`driver-${driverId}`);

  if (!driverCachedData) {
    const driver = await getDriverData(driverId);
    if (!driver) {
      console.log("Driver not found:", driverId);
    }
    driverData = driver || null;
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60,
      JSON.stringify(driver)
    );
  } else {
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60,
      typeof driverCachedData === "string"
        ? driverCachedData
        : JSON.stringify(driverCachedData)
    );
    driverData = JSON.parse(driverCachedData);
  }

  if (!driverData) {
    console.log("No driver data available, skipping location update.");
    return;
  }

  const pointsKey = `points-driver-${driverId}`;

  if (
    (await redisClient.lRange(pointsKey, 0, -1)).length >=
    maxPointsCount(15, 10)
  ) {
    await redisClient.rPop(pointsKey);
  }

  await redisClient.rPush(
    pointsKey,
    JSON.stringify({ lat: data.lat, lng: data.lng, timestamp: Date.now() })
  );
  await redisClient.expire(pointsKey, 15 * 60);

  const response = { ...driverData };
  response.points = (await redisClient.lRange(pointsKey, 0, -1)).map((item) =>
    JSON.parse(item)
  );
  const lastRaw = (await redisClient.lRange(pointsKey, -1, -1))[0];
  response.latest_point = lastRaw ? JSON.parse(lastRaw) : null;

  io.to("admin-channel").emit(
    "drivers-updated",
    await getDriversStates(role, user)
  );
  io.to("admin-channel").emit(`admin-driver-location-updated-${driverId}`, response);
}

// ─── Socket.IO ─────────────────────────────────────────────────────────────────

io.on("connection", async (socket) => {
  console.log(`Socket ${socket.id} connected.`);

  // Per-socket state — no more dangerous globals
  let socketRole = null;
  let socketUser = null;

  try {
    const authToken = socket.handshake.headers.authorization;

    if (!authToken) {
      console.log("No auth token provided.");
      socket.disconnect();
      return;
    }

    const authResult = await verifyToken(authToken);

    if (!authResult || !authResult.user || !authResult.role) {
      console.log("Token verification failed or returned empty.");
      socket.disconnect();
      return;
    }

    const { user, role } = authResult;

    const allowedRoles = ["admin", "company", "driver", "user-company", "user-admin"];
    if (!allowedRoles.includes(role)) {
      console.log("Unauthorized role:", role);
      socket.disconnect();
      return;
    }

    socketRole = role;
    socketUser = user;

    console.log(`Socket ${socket.id} authenticated as role: ${role}, user: ${user.id}`);

    if (role === "admin" || role === "company") {
      socket.join("admin-channel");
      console.log(`User ${user.id} (${role}) joined admin-channel.`);
    }

    socket.on("driver-location-updated", async (data) =>
      locationUpdatedHandler(socket, data, user.id, socketRole, socketUser)
    );

    socket.on("orders-updated", async () => {
      console.log("orders-updated emitted.");
      io.to("admin-channel").emit("orders-updated", await getUnassignedOrders());
    });

    socket.on("change-submited", async () => {
      console.log("change-submited received, emitting driver-changes.");
      io.emit("driver-changes", 1);
    });

    socket.on("drivers-updated", async () => {
      console.log("drivers-updated emitted.");
      io.to("admin-channel").emit(
        "drivers-updated",
        await getDriversStates(socketRole, socketUser)
      );
    });

  } catch (error) {
    console.error("Socket connection error:", error);
    socket.disconnect();
  }

  socket.on("disconnect", () => {
    console.log(`Socket ${socket.id} disconnected.`);
  });
});

// ─── REST endpoints ────────────────────────────────────────────────────────────

app.post("/emit-event", async (req, res) => {
  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["orders-updated", "drivers-updated"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    let data = null;
    if (req.body.event === "orders-updated") data = await getUnassignedOrders();
    if (req.body.event === "drivers-updated") data = await getDriversStates("admin", null);

    io.to("admin-channel").emit(req.body.event, data);
  }

  return res.status(200).json({ message: "Event emitted successfully." });
});

app.post("/driver-event", async (req, res) => {
  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["change-submited"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    console.log("Socket event emitted:", req.body.event);
    io.emit("driver-changes", 1);
  } else {
    console.log("Unsupported event:", req.body.event);
  }

  return res.status(200).json({ message: 1 });
});

app.post("/order-event", async (req, res) => {
  console.log("order-event in");

  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["sendOrderData"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    const orderId = req.body.data?.value;
    if (!orderId) {
      return res.status(400).json({ error: "Missing order id in data.value" });
    }
    const result = await getOrderDetialsData(orderId);
    io.to("admin-channel").emit("sendOrderData", result);
    console.log("result of sendOrderData", result);
  } else {
    console.log("Unsupported event:", req.body.event);
  }

  return res.status(200).json({ sendOrderData: "data has been changed" });
});
