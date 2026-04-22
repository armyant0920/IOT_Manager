using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Data.SqlClient;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using System.Web;
using System.Configuration;

namespace Csharp_MVC_WebSite.DBTool
{
    public class SqlDbHelper
    {
        private readonly string _connstr;
        public IDbConnection Connection
        {
            get { return new SqlConnection(_connstr); }
        }
        /// <summary>
        /// 無參數時預設抓appsetting
        /// </summary>
        public SqlDbHelper() {

            _connstr = ConfigurationManager.AppSettings["connectString"];
        }
        public SqlDbHelper(string connstr)
        {
            _connstr = connstr;
        }

        public class SqlParameter
        {
            public string Sql { get; set; }
            public Dictionary<string, string> Parameters { get; set; }
        }

        public async Task<DataTable> getDataTableAsync(string sql)
        {
            using (IDbConnection conn = Connection)
            {
                try
                {
                    SqlDataAdapter adapter = new SqlDataAdapter(sql, (SqlConnection)conn);
                    DataTable dt = new DataTable();
                    //adapter.Fill(dt);
                    await Task.Run(() => adapter.Fill(dt));
                    return dt;

                }
                catch (Exception ex)
                {
                    Console.WriteLine(ex.Message);
                    Console.WriteLine(ex.StackTrace);
                }

            }
            return null;
        }

        public async Task<DataTable> getDataTableAsync(string sql, Dictionary<string, string> dict)
        {

            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    await conn.OpenAsync();

                    using (var command = conn.CreateCommand())
                    {
                        command.CommandText = sql;

                        foreach (var parameter in dict)
                        {
                            command.Parameters.AddWithValue(parameter.Key, parameter.Value);
                        }
                        using (var reader = await command.ExecuteReaderAsync())
                        {
                            var dataTable = new DataTable();
                            dataTable.Load(reader);
                            return dataTable;
                        }
                    }

                }
            }
            catch (Exception ex)
            {
                Console.WriteLine(ex.Message);
                Console.WriteLine(ex.StackTrace);
            }

            return null;
        }

        public int ExecuteNonQuery(DbCommand cmd)
        {
            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    using (cmd)
                    {
                        // 開啟資料庫連線
                        conn.Open();

                        // 執行 SQL 指令，並取得受影響的行數
                        int rowsAffected = cmd.ExecuteNonQuery();

                        Console.WriteLine($"執行成功，受影響的行數: {rowsAffected}");
                        return rowsAffected;
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"執行fail: {ex.Message}");
            }
            return -1;

        }
        public int ExecuteNonQuery(string sql)
        {
            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    using (SqlCommand command = new SqlCommand(sql, conn))
                    {
                        // 開啟資料庫連線
                        conn.Open();

                        // 執行 SQL 指令，並取得受影響的行數
                        int rowsAffected = command.ExecuteNonQuery();

                        Console.WriteLine($"執行成功，受影響的行數: {rowsAffected}");
                        return rowsAffected;
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"執行fail: {ex.Message}");

            }
            return -1;
        }

        public int ExecuteNonQuery(string sql, Dictionary<string, string> dict)
        {
            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    using (SqlCommand cmd = new SqlCommand(sql, conn))
                    {
                        foreach (string key in dict.Keys)
                        {
                            cmd.Parameters.Add(key, SqlDbType.NVarChar).Value = dict[key];

                        }
                        // 開啟資料庫連線
                        conn.Open();

                        // 執行 SQL 指令，並取得受影響的行數
                        int rowsAffected = cmd.ExecuteNonQuery();

                        Console.WriteLine($"執行成功，受影響的行數: {rowsAffected}");
                        return rowsAffected;
                    }
                }

            }
            catch (Exception ex)
            {
                Console.WriteLine($"執行fail: {ex.Message}");
            }
            return -1;
        }

        /// <summary>
        /// 用於執行傳回單一值的SQL查詢，並且通常在只需要檢索單一值而不是完整結果集時使用
        /// </summary>
        /// <param name="sql"></param>
        /// <param name="dict"></param>
        /// <returns></returns>
        public async Task<int> ExecuteScalarAsync(string sql, Dictionary<string, object> dict) {
            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    using (SqlCommand cmd = new SqlCommand(sql, conn))
                    {
                        cmd.CommandText += ";select scope_identity();";
                        foreach (string key in dict.Keys)
                        {
                            if (key == "image") {
                                cmd.Parameters.Add(key, SqlDbType.VarBinary).Value = dict[key];
                            } else {
                                cmd.Parameters.Add(key, SqlDbType.NVarChar).Value = dict[key];
                            }
                            

                            
                        }
                        // 開啟資料庫連線
                        await conn.OpenAsync();

                        // 執行 SQL 指令，並取得受影響的行數
                        var result = await cmd.ExecuteScalarAsync();
                        int id= Convert.ToInt32(result);
                        ;
                        Console.WriteLine($"執行成功，ID: {id}");
                        return id;
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"執行fail: {ex.Message}");
                return -1;
            }
        }

        public async Task<int> ExecuteNonQueryAsync(string sql, Dictionary<string, object> dict)
        {
            try
            {
                using (SqlConnection conn = (SqlConnection)Connection)
                {
                    using (SqlCommand cmd = new SqlCommand(sql, conn))
                    {
                       
                        foreach (string key in dict.Keys)
                        {
                            cmd.Parameters.Add(key, SqlDbType.NVarChar).Value = dict[key];
                        }
                        // 開啟資料庫連線
                        await conn.OpenAsync();

                        // 執行 SQL 指令，並取得受影響的行數
                        int rowsAffected = await cmd.ExecuteNonQueryAsync();

                        Console.WriteLine($"執行成功，受影響的行數: {rowsAffected}");
                        return rowsAffected;
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"執行fail: {ex.Message}");
                return -1;
            }
        }
        public DataTable getDataTable(string sql, Dictionary<string, string> dict)
        {
            using (SqlConnection conn = (SqlConnection)Connection)
            {
                try
                {

                    using (SqlCommand cmd = new SqlCommand(sql, conn))
                    {
                        if (dict != null)
                        {
                            foreach (string key in dict.Keys)
                            {
                                cmd.Parameters.Add("@" + key, SqlDbType.NVarChar).Value = dict[key];
                            }
                        }
                        // 開啟資料庫連線
                        conn.Open();
                        SqlDataAdapter adapter = new SqlDataAdapter(cmd);

                        DataTable dt = new DataTable();
                        adapter.Fill(dt);
                        return dt;
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine(ex.Message);
                    Console.WriteLine(ex.StackTrace);
                }
            }
            throw new NullReferenceException("getDataTable");
        }


        public bool ExecuteTransaction(params string[] sqls)
        {
            //注意,要使用transaction的回滾,使用的connection當然必須是同一個
            //測試時沒注意到這件事,一直使用獨立的conn執行導致每筆交易都是分開執行達不到預期成果WMINV_PCB_USERPERMISSIONS
            //using (getDBConn()) {
            SqlConnection conn = (SqlConnection)Connection;
            List<DbCommand> cmds = new List<DbCommand>();
            foreach (string sql in sqls)
            {
                DbCommand cmd = conn.CreateCommand();
                cmd.CommandText = sql;
                cmds.Add(cmd);
            }
            using (SqlTransaction tran = conn.BeginTransaction())
            {
                try
                {
                    foreach (DbCommand cmd in cmds)
                    {
                        cmd.Transaction = tran;
                        cmd.ExecuteNonQuery();
                    }
                    tran.Commit();
                    return true;
                }
                catch (Exception ex)
                {
                    Console.WriteLine(ex.Message);
                    //Log4net.ErrorLog("execute transaction occur exception,will roll back ", ex);
                    tran.Rollback();
                    return false;
                }

            }
    
        }

    }
}