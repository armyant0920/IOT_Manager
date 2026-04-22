using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Web;

namespace Csharp_MVC_WebSite.Tool
{
    public static class DataHandler
    {
       
            public static List<Dictionary<string, object>> DataTableToDict(DataTable dt)
            {
                List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
                foreach (DataRow dr in dt.Rows)
                {
                    var dict = new Dictionary<string, object>();
                    foreach (DataColumn col in dt.Columns)
                    {
                        dict[col.ColumnName] = dr[col];

                    }
                    result.Add(dict);

                }
                return result;
            }

        
    }
}